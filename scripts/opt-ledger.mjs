#!/usr/bin/env node
// opt-ledger：优化基线与 7 天复查台账（零依赖）。没改前数不做改动，到期复查，没效果就撤。
// 子命令：
//   add --title <t> --before <b> --expect <e> --undo <u> [--metric <k>] [--days 7]
//   due [--within 1] [--today YYYY-MM-DD] [--json]
//   close <id> --result effective|ineffective|extend|有效|没效果|再看 --now <v> [--note <n>] [--today YYYY-MM-DD]
//   list [--json]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDays } from './due-scan.mjs';
import { KIT, atomicWriteJson, isMainModule, langOf, loadConfig, today } from './lib.mjs';

const RESULT_MAP = {
  effective: 'effective',
  有效: 'effective',
  ineffective: 'ineffective',
  没效果: 'ineffective',
  extend: 'extend',
  再看: 'extend',
};

export function getOptLedgerPath() {
  return process.env.ORCA_KIT_OPT_LEDGER || join(KIT, 'ops', 'optimizations.json');
}

function loadLedger(path) {
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function addOptimization(list, { title, before, expect, undo, metric = null, days = 7 }, todayStr) {
  const arr = Array.isArray(list) ? [...list] : [];
  const nextId = arr.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
  const entry = {
    id: nextId,
    title,
    date: todayStr,
    before,
    expect,
    undo,
    metric: metric || null,
    recheck: addDays(todayStr, Number(days) || 7),
    status: 'watching',
    history: [],
  };
  arr.push(entry);
  return { list: arr, entry };
}

export function dueOptimizations(list, todayStr, withinDays = 1) {
  const cutoff = addDays(todayStr, Number(withinDays) || 0);
  return (list || []).filter((e) => (e.status === 'watching' || e.status === '观察中') && e.recheck <= cutoff);
}

export function closeOptimization(list, id, { result, now, note = '' }, todayStr) {
  const norm = RESULT_MAP[String(result || '').trim().toLowerCase()] || RESULT_MAP[String(result || '').trim()];
  if (!norm) throw new Error(`invalid result "${result}"`);
  const arr = structuredClone(list || []);
  const entry = arr.find((e) => Number(e.id) === Number(id));
  if (!entry) throw new Error(`optimization #${id} not found`);
  entry.history = Array.isArray(entry.history) ? entry.history : [];
  entry.history.push({ date: todayStr, result: norm, now, note });
  if (norm === 'extend') {
    entry.recheck = addDays(todayStr, 7);
    entry.status = 'watching';
  } else {
    entry.status = norm;
  }
  return { list: arr, entry };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const cfg = loadConfig({ required: false }) || {};
  const en = langOf(cfg) === 'en';
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const ledgerPath = getOptLedgerPath();
  const todayStr = opt('--today') || today(cfg.timezone);
  const list = loadLedger(ledgerPath);

  if (cmd === 'add') {
    const title = opt('--title');
    const before = opt('--before');
    const expect = opt('--expect');
    const undo = opt('--undo');
    if (!title || !before || !expect || !undo) {
      console.error('Usage: opt-ledger.mjs add --title <t> --before <b> --expect <e> --undo <u> [--metric <k>] [--days 7]');
      process.exit(2);
    }
    const { list: next, entry } = addOptimization(list, { title, before, expect, undo, metric: opt('--metric'), days: opt('--days') ?? 7 }, todayStr);
    atomicWriteJson(ledgerPath, next);
    console.log(en ? `Recorded #${entry.id}, recheck on ${entry.recheck}` : `已记 #${entry.id}，${entry.recheck} 复查`);
    return;
  }

  if (cmd === 'due') {
    const due = dueOptimizations(list, todayStr, opt('--within') ?? 1);
    if (args.includes('--json')) {
      console.log(JSON.stringify(due, null, 2));
      return;
    }
    if (!due.length) {
      console.log(en ? 'No optimizations due for recheck.' : '没有到期要复查的优化项。');
      return;
    }
    for (const e of due) {
      console.log(`#${e.id} ${e.title}\n  ${en ? 'before' : '改前'}: ${e.before}\n  ${en ? 'expect' : '期望'}: ${e.expect}\n  ${en ? 'undo' : '撤法'}: ${e.undo}`);
    }
    return;
  }

  if (cmd === 'close') {
    const id = args.find((a) => !a.startsWith('--'));
    const result = opt('--result');
    const now = opt('--now');
    if (!id || !result || !now) {
      console.error('Usage: opt-ledger.mjs close <id> --result effective|ineffective|extend --now <v> [--note <n>]');
      process.exit(2);
    }
    const { list: next, entry } = closeOptimization(list, id, { result, now, note: opt('--note') || '' }, todayStr);
    atomicWriteJson(ledgerPath, next);
    console.log(`#${entry.id} -> ${entry.status}${entry.status === 'watching' ? ` (recheck ${entry.recheck})` : ''}`);
    return;
  }

  if (cmd === 'list') {
    if (args.includes('--json')) {
      console.log(JSON.stringify(list, null, 2));
      return;
    }
    if (!list.length) {
      console.log(en ? '(empty optimization ledger)' : '（优化台账为空）');
      return;
    }
    for (const e of list) {
      console.log(`#${e.id} [${e.status}] ${e.date} ${e.title} (recheck ${e.recheck})`);
    }
    return;
  }

  console.error('opt-ledger.mjs add | due | close <id> | list');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
