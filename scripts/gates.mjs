#!/usr/bin/env node
// gates：定时任务的前置闸门（precheck）。零 token：先用小脚本判断「有没有新输入」，没有就不叫醒 AI。
// 退出码 0 = 放行（叫醒 AI），1 = 跳过。任何出错一律放行（宁可多叫一次 AI，不能让任务永远不跑）。
//   gates.mjs reconcile <Bot名> [--force] [--dry-run]
//       值班对账闸：只对结构化节拍/身份字段与定时账本做指纹（忽略话术/规则文案微调），
//       拆分 plans_fp / tasks_fp 并设 2 小时冷却窗防二次空跑；上次放行超过 6 天必放行；上次叫醒失败也放行
//   gates.mjs changed --key <名字> [--path <目录>] [--max-age-days <n>] [--dry-run]
//       有新输入闸：目录（默认工作目录）自上次放行后有新提交或新改动才放行；超过 max-age-days 天也放行一次（默认不设）
//   gates.mjs window [--from 9] [--to 19] [--workday]
//       发送窗口闸：只在本地时区 from 点到 to 点（可再要求工作日）放行，用于对外发消息的一次性任务
// 状态：~/.orca-kit/state/gates.json；放行和跳过都记一行到 state/gates.log。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLedgerRows } from './duty-ledger.mjs';
import { STATE_DIR, botNames, gateLog, isMainModule, langOf, loadConfig, orca, readJson, scanDuty, writeJson, zonedParts } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const STATE = join(STATE_DIR, 'gates.json');
const MAX_AGE_MS = 6 * 86400_000;
const TASKS_COOLDOWN_MS = 2 * 3600_000;
const HEALTHY_RUN_STATUSES = new Set(['completed', 'dispatched', 'dispatching', 'running', 'queued']);
const STRUCTURED_DUTY_KEYS = [
  '项目', 'Project',
  '归谁', 'Owner', 'Assigned to',
  '节拍', 'Schedule', 'Cadence',
  '时区', 'Timezone',
  '工作日', 'Workday',
  '状态', 'Status',
];

const sha = (t) => createHash('sha256').update(t).digest('hex').slice(0, 16);

export function buildDutyFingerprint(secs = [], ledgerRowsByFile = {}) {
  const structured = (secs || []).map((s) => {
    const picked = [];
    for (const k of STRUCTURED_DUTY_KEYS) {
      if (s[k] !== undefined && String(s[k]).trim() !== '') {
        picked.push([k, String(s[k]).trim()]);
      }
    }
    return JSON.stringify(picked);
  }).sort();

  const ledgerEntries = [];
  for (const [file, rows] of Object.entries(ledgerRowsByFile || {}).sort()) {
    for (const r of rows || []) {
      ledgerEntries.push(JSON.stringify({
        file,
        id: r.id || '',
        line: r.line || '',
        role: r.role || '',
        dep: r.dep || '',
        name: r.name || '',
        status: r.status || '',
        expires: r.expires || '',
      }));
    }
  }
  ledgerEntries.sort();
  return sha([...structured, '--ledger--', ...ledgerEntries].join('\n'));
}

export function evaluateReconcileDecision({
  plansFp,
  tasksFp,
  oldState = {},
  nowMs = Date.now(),
  force = false,
  maxAgeMs = MAX_AGE_MS,
  cooldownMs = TASKS_COOLDOWN_MS,
}) {
  if (force) return { go: true, reason: 'force' };
  const oldPlansFp = oldState?.plans_fp ?? oldState?.fp ?? null;
  const oldTasksFp = oldState?.tasks_fp ?? null;
  const lastTs = Number(oldState?.ts || 0);
  const ageMs = nowMs - lastTs;

  if (!oldPlansFp) return { go: true, reason: 'first' };
  if (ageMs >= maxAgeMs) return { go: true, reason: 'weekly' };
  if (plansFp !== oldPlansFp) return { go: true, reason: 'plans-changed' };
  if (oldTasksFp !== null && tasksFp !== oldTasksFp) {
    if (ageMs < cooldownMs) {
      return { go: false, reason: `tasks-changed within cooldown (${Math.round(ageMs / 60_000)}m)` };
    }
    return { go: true, reason: 'tasks-changed' };
  }
  if (oldTasksFp === null && tasksFp !== oldState?.tasks_fp) {
    return { go: false, reason: `unchanged plans (last pass ${(ageMs / 3600_000).toFixed(0)}h ago)` };
  }
  return { go: false, reason: `unchanged (last pass ${(ageMs / 3600_000).toFixed(0)}h ago)` };
}

function collectLedgerRowsByFile(secs = []) {
  const seen = new Set();
  const byFile = {};
  for (const s of secs) {
    const f = s.file;
    if (!f || seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    try {
      const rows = parseLedgerRows(readFileSync(f, 'utf8'));
      if (rows.length) byFile[f] = rows;
    } catch {
      continue;
    }
  }
  return byFile;
}

function main() {
  const args = process.argv.slice(2);
  const kind = args.shift();
  const flag = (k) => args.includes(k);
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const DRY = flag('--dry-run');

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
      // 1) 值班说明：只取结构化节拍/身份字段与定时账本，忽略话术文案微调
      const secs = scanDuty(cfg.workRoot, langOf(cfg) === 'en').filter((s) => {
        const who = s['归谁'] || s['Owner'] || s['Assigned to'] || names.work;
        return who.includes(bot);
      });
      const plansFp = buildDutyFingerprint(secs, collectLedgerRowsByFile(secs));
      // 2) 值班任务：名字、节拍、是否启用
      const list = orca(['automations', 'list'], { json: true, allowFail: true });
      if (!list) throw new Error('orca unreachable');
      const autos = list.result?.automations || [];
      const me = autos.find((a) => a.name === `值班对账·${bot}` || a.name === `Duty Sync · ${bot}`);
      if (!me) throw new Error('找不到值班对账任务 / reconcile task not found');
      const tasksFp = sha(
        autos
          .filter((a) => /^(值班·|Duty · )/.test(a.name))
          .map((a) => `${a.name}|${a.rrule}|${a.enabled}`)
          .sort()
          .join('\n')
      );
      // 3) 上次真叫醒的对账没跑成，就不能信记下的指纹
      const runs = orca(['automations', 'runs', '--id', me.id, '--limit', '5'], { json: true, allowFail: true })?.result?.runs || [];
      const woke = runs.find((r) => r.status !== 'skipped_precheck');
      if (woke && !HEALTHY_RUN_STATUSES.has(woke.status)) throw new Error(`last run ${woke.status}`);

      const old = readJson(STATE, {})[key] || {};
      const decision = evaluateReconcileDecision({ plansFp, tasksFp, oldState: old, nowMs: Date.now(), force: flag('--force') });
      if (!decision.go) verdict(bot, false, decision.reason);
      save(key, { fp: plansFp, plans_fp: plansFp, tasks_fp: tasksFp, ts: Date.now() });
      verdict(bot, true, decision.reason);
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
}

if (isMainModule(import.meta.url)) main();
