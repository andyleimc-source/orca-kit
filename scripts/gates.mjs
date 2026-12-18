#!/usr/bin/env node
// gates：定时任务的前置闸门（precheck）。零 token：先用小脚本判断「有没有新输入」，没有就不叫醒 AI。
// 退出码 0 = 放行（叫醒 AI），1 = 跳过。任何出错一律放行（宁可多叫一次 AI，不能让任务永远不跑）。
//   gates.mjs reconcile <Bot名> [--force] [--dry-run]
//       值班对账闸：值班说明和值班任务都没变就跳过；上次放行超过 6 天必放行；上次叫醒的对账没跑成也放行
//   gates.mjs changed --key <名字> [--path <目录>] [--max-age-days <n>] [--dry-run]
//       有新输入闸：目录（默认工作目录）自上次放行后有新提交或新改动才放行；超过 max-age-days 天也放行一次（默认不设）
//   gates.mjs window [--from 9] [--to 19] [--workday]
//       发送窗口闸：只在本地时区 from 点到 to 点（可再要求工作日）放行，用于对外发消息的一次性任务
// 状态：~/.orca-kit/state/gates.json；放行和跳过都记一行到 state/gates.log。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_DIR, botNames, gateLog, langOf, loadConfig, orca, readJson, scanDuty, writeJson, zonedParts } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const kind = args.shift();
const flag = (k) => args.includes(k);
const opt = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = flag('--dry-run');
const STATE = join(STATE_DIR, 'gates.json');
const MAX_AGE_MS = 6 * 86400_000;
const sha = (t) => createHash('sha256').update(t).digest('hex').slice(0, 16);

function verdict(name, go, why) {
  console.log(`${go ? 'go' : 'skip'}: ${name} ${why}`);
  if (!DRY) gateLog('gate:' + kind, name, go ? 'go' : 'skip', why);
  process.exit(go ? 0 : 1);
}

function save(key, value) {
  if (DRY) return;
  const st = readJson(STATE, {});
  st[key] = value;
  writeJson(STATE, st);
}

function reconcile() {
  const cfg = loadConfig();
  const bot = args.find((a) => !a.startsWith('--'));
  const names = botNames(cfg);
  if (!bot) {
    console.error('usage: gates.mjs reconcile <Bot> [--force] [--dry-run]');
    process.exit(2);
  }
  const key = 'reconcile:' + bot;
  try {
    // 1) 值班说明：归这个 Bot 的（没写「归谁/Owner」的默认算工作执行官）
    const secs = scanDuty(cfg.workRoot, langOf(cfg) === 'en').filter((s) => {
      const who = s['归谁'] || s['Owner'] || s['Assigned to'] || names.work;
      return who.includes(bot);
    });
    const duty = secs.map((s) => JSON.stringify(Object.entries(s).filter(([k]) => k !== 'file').sort())).sort();
    // 2) 值班任务：名字、节拍、是否启用
    // 直接用 allowFail：orca 找不到或报错时，lib 默认会 process.exit(1)，那会变成「跳过」，闸门必须出错放行
    const list = orca(['automations', 'list'], { json: true, allowFail: true });
    if (!list) throw new Error('orca unreachable');
    const autos = list.result?.automations || [];
    const me = autos.find((a) => a.name === `值班对账·${bot}` || a.name === `Duty Sync · ${bot}`);
    if (!me) throw new Error('找不到值班对账任务 / reconcile task not found');
    const tasks = autos
      .filter((a) => /^(值班·|Duty · )/.test(a.name))
      .map((a) => `${a.name}|${a.rrule}|${a.enabled}`)
      .sort();
    // 3) 上次真叫醒的对账没跑成，就不能信记下的指纹
    const runs = orca(['automations', 'runs', '--id', me.id, '--limit', '5'], { json: true, allowFail: true })?.result?.runs || [];
    const woke = runs.find((r) => r.status !== 'skipped_precheck');
    if (woke && !['completed', 'dispatched', 'running', 'queued'].includes(woke.status)) throw new Error(`last run ${woke.status}`);

    const fp = sha([...duty, '--', ...tasks].join('\n'));
    const old = readJson(STATE, {})[key] || {};
    const age = Date.now() - (old.ts || 0);
    if (!flag('--force') && old.fp === fp && age < MAX_AGE_MS) {
      verdict(bot, false, `unchanged (last pass ${(age / 3600_000).toFixed(0)}h ago)`);
    }
    save(key, { fp, ts: Date.now() });
    verdict(bot, true, flag('--force') ? 'force' : !old.fp ? 'first' : old.fp !== fp ? 'changed' : 'weekly');
  } catch (e) {
    verdict(bot, true, `fingerprint error (${String(e.message).slice(0, 80)}), pass`);
  }
}

function dirFingerprint(root) {
  const git = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (git.status === 0) {
    const st = spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }).stdout || '';
    return sha(git.stdout.trim() + '\n' + st);
  }
  const rows = [];
  const walk = (d, depth) => {
    if (depth > 6 || rows.length > 20000) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else {
        const s = statSync(p);
        rows.push(`${p}|${s.size}|${Math.floor(s.mtimeMs)}`);
      }
    }
  };
  walk(root, 0);
  return sha(rows.sort().join('\n'));
}

function changed() {
  const key = opt('--key');
  if (!key) {
    console.error('usage: gates.mjs changed --key <name> [--path <dir>] [--max-age-days <n>]');
    process.exit(2);
  }
  try {
    const cfg = loadConfig({ required: false });
    const root = opt('--path') || cfg?.workRoot;
    if (!root || !existsSync(root)) throw new Error('no path');
    const fp = dirFingerprint(root);
    const k = 'changed:' + key;
    const old = readJson(STATE, {})[k] || {};
    const maxAge = opt('--max-age-days') ? Number(opt('--max-age-days')) * 86400_000 : Infinity;
    if (old.fp === fp && Date.now() - (old.ts || 0) < maxAge) verdict(key, false, 'no new input');
    save(k, { fp, ts: Date.now() });
    verdict(key, true, old.fp ? 'new input' : 'first');
  } catch (e) {
    verdict(key, true, `error (${String(e.message).slice(0, 80)}), pass`);
  }
}

function windowGate() {
  const cfg = loadConfig({ required: false }) || {};
  const from = Number(opt('--from') ?? 9);
  const to = Number(opt('--to') ?? 19);
  const h = zonedParts(new Date(), cfg.timezone).h;
  if (h < from || h >= to) verdict('window', false, `hour ${h} outside ${from}-${to}`);
  if (flag('--workday')) {
    const r = spawnSync(process.execPath, [join(HERE, 'workday.mjs')], { encoding: 'utf8' });
    if (r.status === 1) verdict('window', false, 'not a workday');
  }
  verdict('window', true, `hour ${h}`);
}

const fn = { reconcile, changed, window: windowGate }[kind];
if (!fn) {
  console.error('gates.mjs reconcile <Bot> | changed --key <k> | window [--from 9 --to 19 --workday]');
  process.exit(2);
}
fn();
