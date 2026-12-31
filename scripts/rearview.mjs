#!/usr/bin/env node
// rearview：封闭词表诚实故障足迹账本（只追加、fail-closed、单调状态 ? / ✓ / !，零依赖）。
// 硬原则：
//   1. source / chain / status / error_code / run_id 均须匹配封闭白名单或正则，拒绝任意自由文本，绝不存密钥、PII、提示词或正文。
//   2. 单调状态：rank { '?': 0, '✓': 1, '!': 2 }——同一 run_id 一旦出现 '!'，后续写入或归并永远不能被抹回 '✓' 或 '?'。
//   3. 绝不自动注入任何模型上下文，仅供周检与复盘统计异常排行。
// 用法：
//   node scripts/rearview.mjs record --source <s> --run-id <id> --chain <n1,n2> [--status ?|✓|!] [--error-code <c>] [--at YYYY-MM-DDTHH:MM] [--log <p>] [--json]
//   node scripts/rearview.mjs last [--limit 20] [--source <s>] [--status ?|✓|!] [--log <p>] [--json]
//   node scripts/rearview.mjs stats [--days 7] [--source <s>] [--log <p>] [--json]
//   node scripts/rearview.mjs anomalies [--days 7] [--limit 15] [--source <s>] [--log <p>] [--json]
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { STATE_DIR, isMainModule } from './lib.mjs';

export const ALLOWED_SOURCES = new Set([
  'worker-dispatch', 'worker-accept', 'outbound-guard', 'decay-guard',
  'bot-card', 'duty-ledger', 'wip-guard', 'patrol',
  'gates', 'collab-audit', 'ops-weekly', 'mailroom',
]);

export const ALLOWED_NODES = new Set([
  'secret_check', 'outbound_plan', 'outbound_submit', 'outbound_reconcile',
  'card_lint', 'card_trust', 'card_dedupe', 'card_fp', 'card_binding', 'card_submit',
  'accept_parse', 'accept_git', 'accept_scope', 'accept_base_test', 'accept_verdict',
  'gate_check', 'decay_eval', 'ledger_check', 'wip_admit',
]);

export const ALLOWED_STATUSES = new Set(['?', '✓', '!']);

export const ALLOWED_ERROR_CODES = new Set([
  'SECRET_BLOCKED', 'RECONCILE_REQUIRED', 'PROBE_INCONCLUSIVE', 'OUTBOUND_ERR',
  'CARD_LINT_ERR', 'CARD_STALE', 'CARD_DUP', 'ACCEPT_FAIL', 'ACCEPT_WARN',
  'BASE_TEST_EDITED', 'SCOPE_VIOLATION', 'UNPUSHED_COMMIT', 'STALL_REPEAT',
  'GATE_ERR', 'WIP_BLOCKED', 'ORPHAN_UPSTREAM',
]);

export const RUN_ID_RE = /^[A-Za-z0-9_.:-]{2,80}$/;
const MINUTE_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const STATUS_RANK = { '?': 0, '✓': 1, '!': 2 };

export function getRearviewLogPath(override) {
  return resolve(override || process.env.ORCA_KIT_REARVIEW_LOG || join(STATE_DIR, 'rearview.jsonl'));
}

function nowMinuteIso(now = new Date()) {
  return now.toISOString().slice(0, 16);
}

function parseChain(chain) {
  const arr = Array.isArray(chain)
    ? chain
    : String(chain || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!arr.length) throw new Error('chain must contain at least one allowed node');
  const unique = [];
  for (const node of arr) {
    if (!ALLOWED_NODES.has(node)) {
      throw new Error(`disallowed chain node "${node}"`);
    }
    if (!unique.includes(node)) unique.push(node);
  }
  return unique;
}

export function validateFootprint({ source, runId, chain, status = '?', errorCode = null, at }) {
  if (!ALLOWED_SOURCES.has(source)) throw new Error(`disallowed source "${source}"`);
  const cleanRunId = String(runId || '').trim();
  if (!RUN_ID_RE.test(cleanRunId)) throw new Error(`invalid run_id "${cleanRunId}"`);
  const cleanChain = parseChain(chain);
  if (!ALLOWED_STATUSES.has(status)) throw new Error(`disallowed status "${status}"`);
  const cleanErr = errorCode ? String(errorCode).trim() : null;
  if (cleanErr && !ALLOWED_ERROR_CODES.has(cleanErr)) {
    throw new Error(`disallowed error_code "${cleanErr}"`);
  }
  const t = at ? String(at).trim() : nowMinuteIso();
  if (!MINUTE_TS_RE.test(t)) throw new Error(`invalid minute timestamp "${t}" (expected YYYY-MM-DDTHH:MM)`);
  const row = { t, run_id: cleanRunId, source, chain: cleanChain, status };
  if (cleanErr) row.error_code = cleanErr;
  return row;
}

export function readRawEntries(logPath) {
  const p = getRearviewLogPath(logPath);
  if (!existsSync(p)) return [];
  const rows = [];
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && ALLOWED_SOURCES.has(obj.source) && ALLOWED_STATUSES.has(obj.status) && RUN_ID_RE.test(obj.run_id || '')) {
        rows.push(obj);
      }
    } catch {
      continue;
    }
  }
  return rows;
}

export function mergeRuns(entries) {
  const byRun = new Map();
  for (const e of entries || []) {
    const key = `${e.source}::${e.run_id}`;
    const prev = byRun.get(key);
    if (!prev) {
      byRun.set(key, {
        t: e.t,
        first_t: e.t,
        run_id: e.run_id,
        source: e.source,
        chain: [...(e.chain || [])],
        status: e.status,
        error_code: e.error_code || null,
        events: 1,
      });
      continue;
    }
    const mergedChain = [...prev.chain];
    for (const n of e.chain || []) if (!mergedChain.includes(n)) mergedChain.push(n);
    const nextRank = STATUS_RANK[e.status] ?? 0;
    const prevRank = STATUS_RANK[prev.status] ?? 0;
    const status = nextRank >= prevRank ? e.status : prev.status;
    let errorCode = prev.error_code;
    if (e.error_code && (status === '!' || !errorCode)) errorCode = e.error_code;
    byRun.set(key, {
      ...prev,
      t: e.t >= prev.t ? e.t : prev.t,
      first_t: e.t < prev.first_t ? e.t : prev.first_t,
      chain: mergedChain,
      status,
      error_code: errorCode,
      events: prev.events + 1,
    });
  }
  return [...byRun.values()].sort((a, b) => (a.t === b.t ? 0 : a.t > b.t ? -1 : 1));
}

export function recordFootprint({ source, runId, chain, status = '?', errorCode = null, at, logPath }) {
  const entry = validateFootprint({ source, runId, chain, status, errorCode, at });
  const target = getRearviewLogPath(logPath);
  const existing = readRawEntries(target).filter((r) => r.source === source && r.run_id === entry.run_id);
  const prevMaxRank = existing.reduce((m, r) => Math.max(m, STATUS_RANK[r.status] ?? 0), -1);
  if ((STATUS_RANK[entry.status] ?? 0) < prevMaxRank) {
    // 保持单调：一旦出现过 '!'，新写入事件按既有最高严重度封顶，绝不洗白。
    const highest = Object.entries(STATUS_RANK).find(([, rk]) => rk === prevMaxRank)?.[0] || entry.status;
    entry.status = highest;
    if (!entry.error_code) {
      const prevErr = [...existing].reverse().find((r) => r.error_code)?.error_code;
      if (prevErr) entry.error_code = prevErr;
    }
  }
  mkdirSync(dirname(target), { recursive: true });
  appendFileSync(target, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

export function emitFootprintSafe(params) {
  if (process.env.ORCA_KIT_REARVIEW_DISABLE === '1') return null;
  try {
    return recordFootprint(params);
  } catch {
    return null;
  }
}

function filterByDays(runs, days, nowMs = Date.now()) {
  if (!Number.isFinite(days) || days <= 0) return runs;
  const cutoffMs = nowMs - days * 86400_000;
  return runs.filter((r) => {
    const parsed = Date.parse(`${r.t}:00Z`);
    return !Number.isFinite(parsed) || parsed >= cutoffMs;
  });
}

export function summarizeRearview({ logPath, days = 7, source = '', nowMs = Date.now() } = {}) {
  let runs = mergeRuns(readRawEntries(logPath));
  if (source) runs = runs.filter((r) => r.source === source);
  runs = filterByDays(runs, days, nowMs);
  const byStatus = { '?': 0, '✓': 0, '!': 0 };
  const bySource = {};
  const byErrorCode = {};
  for (const r of runs) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    bySource[r.source] = bySource[r.source] || { '?': 0, '✓': 0, '!': 0, total: 0 };
    bySource[r.source][r.status] += 1;
    bySource[r.source].total += 1;
    if (r.error_code) byErrorCode[r.error_code] = (byErrorCode[r.error_code] || 0) + 1;
  }
  return { days, total_runs: runs.length, by_status: byStatus, by_source: bySource, by_error_code: byErrorCode };
}

export function listAnomalies({ logPath, days = 7, limit = 15, source = '', nowMs = Date.now() } = {}) {
  let runs = mergeRuns(readRawEntries(logPath));
  if (source) runs = runs.filter((r) => r.source === source);
  runs = filterByDays(runs, days, nowMs).filter((r) => r.status === '!' || r.status === '?');
  const buckets = new Map();
  for (const r of runs) {
    const key = `${r.source}::${r.error_code || (r.status === '!' ? 'UNCLASSIFIED_FAIL' : 'PENDING_UNKNOWN')}`;
    const cur = buckets.get(key) || {
      source: r.source,
      status: r.status,
      error_code: r.error_code || null,
      count: 0,
      last_t: r.t,
      sample_run_ids: [],
    };
    cur.count += 1;
    if (r.status === '!') cur.status = '!';
    if (r.t > cur.last_t) cur.last_t = r.t;
    if (cur.sample_run_ids.length < 3) cur.sample_run_ids.push(r.run_id);
    buckets.set(key, cur);
  }
  return [...buckets.values()]
    .sort((a, b) => (STATUS_RANK[b.status] - STATUS_RANK[a.status]) || (b.count - a.count) || (b.last_t > a.last_t ? 1 : -1))
    .slice(0, limit);
}

function parseOpts(args) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') opts.json = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) opts[a.slice(2, eq)] = a.slice(eq + 1);
      else opts[a.slice(2)] = args[++i];
    }
  }
  return opts;
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const opts = parseOpts(args);

  if (cmd === 'record') {
    try {
      const row = recordFootprint({
        source: opts.source,
        runId: opts['run-id'],
        chain: opts.chain,
        status: opts.status || '?',
        errorCode: opts['error-code'] || null,
        at: opts.at || undefined,
        logPath: opts.log,
      });
      if (opts.json) console.log(JSON.stringify(row));
      else console.log(`${row.t} ${row.source} ${row.run_id} [${row.status}] ${row.chain.join('->')}${row.error_code ? ` (${row.error_code})` : ''}`);
      return;
    } catch (e) {
      console.error(`rearview record rejected: ${e.message}`);
      process.exit(2);
    }
  }

  if (cmd === 'last') {
    const limit = Number(opts.limit ?? 20);
    let runs = mergeRuns(readRawEntries(opts.log));
    if (opts.source) runs = runs.filter((r) => r.source === opts.source);
    if (opts.status) runs = runs.filter((r) => r.status === opts.status);
    runs = runs.slice(0, limit);
    if (opts.json) console.log(JSON.stringify({ count: runs.length, runs }, null, 2));
    else if (!runs.length) console.log('No rearview records.');
    else for (const r of runs) console.log(`${r.t} [${r.status}] ${r.source} ${r.run_id} ${r.chain.join('->')}${r.error_code ? ` (${r.error_code})` : ''}`);
    return;
  }

  if (cmd === 'stats') {
    const days = Number(opts.days ?? 7);
    const res = summarizeRearview({ logPath: opts.log, days, source: opts.source || '' });
    if (opts.json) console.log(JSON.stringify(res, null, 2));
    else console.log(`Rearview (${days}d): total=${res.total_runs} ok=${res.by_status['✓']} pending=${res.by_status['?']} fail=${res.by_status['!']}`);
    return;
  }

  if (cmd === 'anomalies') {
    const days = Number(opts.days ?? 7);
    const limit = Number(opts.limit ?? 15);
    const rows = listAnomalies({ logPath: opts.log, days, limit, source: opts.source || '' });
    if (opts.json) console.log(JSON.stringify({ days, count: rows.length, anomalies: rows }, null, 2));
    else if (!rows.length) console.log(`No anomalies in the last ${days}d.`);
    else for (const a of rows) console.log(`[${a.status}] ${a.source} ${a.error_code || 'UNKNOWN'} x${a.count} (last ${a.last_t})`);
    return;
  }

  console.error('rearview.mjs record | last | stats | anomalies');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
