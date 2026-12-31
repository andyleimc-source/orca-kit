#!/usr/bin/env node
// outbound-guard：四态幂等外发与崩后先对账 CLI（零依赖，复用 secret-guard.mjs 退码 6）。
// 生命周期：Planned (prepared/retry_allowed/failed_pre_send/aborted) -> Submitted (dispatching) -> Confirmed | Unknown (uncertain)
// --probe-cmd 退出码契约（只读查远端是否已生效）：
//   0 = 远端已存在（标 Confirmed，永不补发）
//   3 = 远端明确不存在（标 retry_allowed，解锁单次补发）
//   其他 = 探测无结论（保持 Unknown 硬拒补发，退码 4）
// 用法：
//   node scripts/outbound-guard.mjs run --action-id <id> --channel <ch> --cmd <cmd> [--kind other] [--target <t>] [--summary <s>] [--probe-cmd <cmd>] [--reconcile-first] [--timeout 60] [--dry-run] [--json]
//   node scripts/outbound-guard.mjs list [--status all|needs_reconcile|uncertain|dispatching|confirmed|prepared|retry_allowed] [--kind <k>] [--json]
//   node scripts/outbound-guard.mjs show <action-id> [--json]
//   node scripts/outbound-guard.mjs reconcile <action-id> (--outcome confirmed|not_sent --evidence <why> | --probe-cmd <cmd>) [--timeout 60] [--json]
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { DRY, STATE_DIR, atomicWriteJson, isMainModule, readJson } from './lib.mjs';
import { emitFootprintSafe } from './rearview.mjs';
import { BLOCK_EXIT_CODE, formatFindings, scanText } from './secret-guard.mjs';

export const VALID_ACTION_KINDS = new Set(['message', 'pr', 'comment', 'card', 'email', 'webhook', 'other']);
const NEEDS_RECONCILE_STATUSES = new Set(['dispatching', 'uncertain']);

export function getLedgerPath(override) {
  return resolve(override || process.env.ORCA_KIT_ACTION_LEDGER || join(STATE_DIR, 'action-ledger.json'));
}

export function lifecycleStage(status) {
  const s = String(status || '');
  if (s === 'confirmed') return 'Confirmed';
  if (s === 'dispatching') return 'Submitted';
  if (s === 'uncertain') return 'Unknown';
  return 'Planned';
}

export function loadLedger(ledgerPath) {
  const target = getLedgerPath(ledgerPath);
  const data = readJson(target, null);
  if (data && typeof data === 'object' && data.actions && typeof data.actions === 'object') return data;
  return { version: 1, actions: {} };
}

function saveLedger(ledger, ledgerPath) {
  const target = getLedgerPath(ledgerPath);
  atomicWriteJson(target, ledger);
  if (process.platform !== 'win32') {
    try {
      chmodSync(target, 0o600);
    } catch {}
  }
}

function payloadHash(text) {
  return createHash('sha256').update(String(text || '')).digest('hex').slice(0, 16);
}

export function getAction(actionId, { ledgerPath } = {}) {
  const ledger = loadLedger(ledgerPath);
  const row = ledger.actions[String(actionId || '')];
  return row ? { ...row } : null;
}

export function listActions({ status = 'all', kind = '', ledgerPath } = {}) {
  const ledger = loadLedger(ledgerPath);
  let rows = Object.values(ledger.actions || {});
  if (status === 'needs_reconcile') rows = rows.filter((r) => NEEDS_RECONCILE_STATUSES.has(r.status));
  else if (status && status !== 'all') rows = rows.filter((r) => r.status === status);
  if (kind) rows = rows.filter((r) => (r.action_kind || 'other') === kind);
  return rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

export function needsReconcile({ ledgerPath } = {}) {
  return listActions({ status: 'needs_reconcile', ledgerPath });
}

export function reconcileAction(actionId, { outcome, evidence = '', ledgerPath } = {}) {
  const id = String(actionId || '').trim();
  if (!id) return { ok: false, exitCode: 1, code: 'INVALID_ID', reason: 'missing action_id' };
  if (!['confirmed', 'not_sent'].includes(outcome)) {
    return { ok: false, exitCode: 1, code: 'INVALID_OUTCOME', reason: `invalid outcome: ${outcome}` };
  }
  const ledger = loadLedger(ledgerPath);
  const existing = ledger.actions[id];
  if (!existing) {
    return { ok: false, exitCode: 1, code: 'NOT_FOUND', reason: `action not found: ${id}` };
  }
  if (existing.status === 'confirmed') {
    return { ok: true, exitCode: 0, code: 'ALREADY_CONFIRMED', stage: 'Confirmed', action: { ...existing } };
  }
  const now = new Date().toISOString();
  const nextStatus = outcome === 'confirmed' ? 'confirmed' : 'retry_allowed';
  existing.status = nextStatus;
  existing.updated_at = now;
  existing.reconcile_history = Array.isArray(existing.reconcile_history) ? existing.reconcile_history : [];
  existing.reconcile_history.push({ at: now, outcome, evidence: String(evidence || '').slice(0, 300) });
  saveLedger(ledger, ledgerPath);
  return { ok: true, exitCode: 0, code: nextStatus === 'confirmed' ? 'RECONCILED_CONFIRMED' : 'RETRY_UNLOCKED', stage: lifecycleStage(nextStatus), action: { ...existing } };
}

export function reconcileWithProbe(actionId, probeFn, { ledgerPath } = {}) {
  const existing = getAction(actionId, { ledgerPath });
  if (!existing) {
    return { ok: false, exitCode: 1, code: 'NOT_FOUND', reason: `action not found: ${actionId}` };
  }
  if (existing.status === 'confirmed') {
    return { ok: true, exitCode: 0, code: 'ALREADY_CONFIRMED', stage: 'Confirmed', action: existing };
  }
  let outcome = 'unknown';
  let evidence = '';
  try {
    const res = probeFn(existing);
    outcome = res?.outcome || 'unknown';
    evidence = String(res?.evidence || '').slice(0, 300);
  } catch (e) {
    outcome = 'unknown';
    evidence = String(e?.message || e).slice(0, 240);
  }
  if (outcome === 'confirmed' || outcome === 'not_sent') {
    return reconcileAction(actionId, { outcome, evidence, ledgerPath });
  }
  const ledger = loadLedger(ledgerPath);
  const rec = ledger.actions[actionId];
  if (rec) {
    const now = new Date().toISOString();
    rec.status = 'uncertain';
    rec.updated_at = now;
    rec.reconcile_history = Array.isArray(rec.reconcile_history) ? rec.reconcile_history : [];
    rec.reconcile_history.push({ at: now, outcome: 'unknown', evidence });
    saveLedger(ledger, ledgerPath);
  }
  return {
    ok: false,
    exitCode: 4,
    code: 'PROBE_INCONCLUSIVE',
    stage: 'Unknown',
    reason: evidence || 'probe returned inconclusive result',
    action: rec ? { ...rec } : existing,
  };
}

export function runIdempotentAction({
  actionId,
  channel,
  sendFn,
  kind = 'other',
  target = '',
  summary = '',
  payloadText = '',
  probeFn = null,
  reconcileFirst = false,
  secretDirs,
  ledgerPath,
}) {
  const id = String(actionId || '').trim();
  if (!id) return { ok: false, exitCode: 1, code: 'INVALID_ID', stage: 'Planned', reason: 'missing action_id' };
  const safeKind = VALID_ACTION_KINDS.has(kind) ? kind : 'other';

  const secretRes = scanText([payloadText, summary, target].filter(Boolean).join('\n'), { dirs: secretDirs });
  if (secretRes.blocked) {
    return {
      ok: false,
      exitCode: BLOCK_EXIT_CODE,
      code: 'SECRET_BLOCKED',
      stage: 'Planned',
      reason: `secret detected (no value echoed): ${formatFindings(secretRes.findings)}`,
      findings: secretRes.findings,
    };
  }

  const ledger = loadLedger(ledgerPath);
  const existing = ledger.actions[id];
  if (existing?.status === 'confirmed') {
    return { ok: true, exitCode: 0, code: 'ALREADY_SENT', stage: 'Confirmed', action: { ...existing } };
  }

  if (existing && NEEDS_RECONCILE_STATUSES.has(existing.status)) {
    if (reconcileFirst && typeof probeFn === 'function') {
      const rec = reconcileWithProbe(id, probeFn, { ledgerPath });
      if (!rec.ok) return rec;
      if (rec.action.status === 'confirmed') {
        return { ok: true, exitCode: 0, code: 'ALREADY_SENT', stage: 'Confirmed', action: rec.action };
      }
      // retry_allowed -> reload and continue once
    } else {
      return {
        ok: false,
        exitCode: 4,
        code: 'RECONCILE_REQUIRED',
        stage: 'Unknown',
        reason: `action "${id}" is in "${existing.status}" state; run reconcile before retrying`,
        action: { ...existing },
      };
    }
  }

  const freshLedger = loadLedger(ledgerPath);
  const now = new Date().toISOString();
  const prev = freshLedger.actions[id] || {};
  const record = {
    action_id: id,
    action_kind: safeKind,
    channel: String(channel || prev.channel || ''),
    target: String(target || prev.target || ''),
    summary: String(summary || prev.summary || ''),
    payload_hash: payloadHash(payloadText),
    attempts: (prev.attempts || 0) + 1,
    status: 'dispatching',
    created_at: prev.created_at || now,
    updated_at: now,
    reconcile_history: prev.reconcile_history || [],
  };
  freshLedger.actions[id] = record;
  saveLedger(freshLedger, ledgerPath);

  try {
    const out = sendFn();
    const afterLedger = loadLedger(ledgerPath);
    const doneRec = afterLedger.actions[id] || record;
    doneRec.status = 'confirmed';
    doneRec.updated_at = new Date().toISOString();
    doneRec.result_note = String(out ?? 'ok').slice(0, 300);
    afterLedger.actions[id] = doneRec;
    saveLedger(afterLedger, ledgerPath);
    return { ok: true, exitCode: 0, code: 'CONFIRMED', stage: 'Confirmed', action: { ...doneRec } };
  } catch (e) {
    const failLedger = loadLedger(ledgerPath);
    const failRec = failLedger.actions[id] || record;
    failRec.status = 'uncertain';
    failRec.updated_at = new Date().toISOString();
    failRec.last_error = String(e?.message || e).slice(0, 300);
    failLedger.actions[id] = failRec;
    saveLedger(failLedger, ledgerPath);
    return {
      ok: false,
      exitCode: 1,
      code: 'DISPATCH_UNCERTAIN',
      stage: 'Unknown',
      reason: failRec.last_error,
      action: { ...failRec },
    };
  }
}

function runShell(cmd, timeoutSec = 60) {
  const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: Math.max(1, timeoutSec) * 1000 });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim().slice(0, 300);
  if (r.error) return { rc: r.error.code === 'ETIMEDOUT' ? 124 : 1, out: r.error.message || out };
  return { rc: r.status ?? 1, out };
}

function makeProbeFn(probeCmd, timeoutSec = 60) {
  return () => {
    const { rc, out } = runShell(probeCmd, Math.min(timeoutSec, 60));
    if (rc === 0) return { outcome: 'confirmed', evidence: out || 'probe rc=0' };
    if (rc === 3) return { outcome: 'not_sent', evidence: out || 'probe rc=3' };
    return { outcome: 'unknown', evidence: `probe rc=${rc}: ${out}` };
  };
}

function parseOpts(args) {
  const positionals = [];
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json' || a === '--reconcile-first' || a === '--dry-run') opts[a.slice(2)] = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) opts[a.slice(2, eq)] = a.slice(eq + 1);
      else opts[a.slice(2)] = args[++i];
    } else positionals.push(a);
  }
  return { positionals, opts };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const { positionals, opts } = parseOpts(args);
  const ledgerPath = opts.ledger ? resolve(opts.ledger) : getLedgerPath();
  const asJson = Boolean(opts.json);
  const timeoutSec = Number(opts.timeout ?? 60);

  if (cmd === 'run') {
    const actionId = opts['action-id'];
    const channel = opts.channel;
    const shellCmd = opts.cmd;
    if (!actionId || !channel || !shellCmd) {
      console.error('Usage: outbound-guard.mjs run --action-id <id> --channel <ch> --cmd <cmd> [--kind other] [--target <t>] [--summary <s>] [--probe-cmd <cmd>] [--reconcile-first] [--timeout 60] [--dry-run] [--json]');
      process.exit(2);
    }
    const secretCheck = scanText([shellCmd, opts.summary || '', opts.target || '', opts['probe-cmd'] || ''].join('\n'));
    if (secretCheck.blocked) {
      emitFootprintSafe({ source: 'outbound-guard', runId: actionId, chain: ['secret_check'], status: '!', errorCode: 'SECRET_BLOCKED' });
      if (asJson) console.log(JSON.stringify({ ok: false, code: 'SECRET_BLOCKED', action_id: actionId, findings: secretCheck.findings }));
      else console.error(`BLOCKED [SECRET_BLOCKED] ${actionId} (no value echoed): ${formatFindings(secretCheck.findings)}`);
      process.exit(BLOCK_EXIT_CODE);
    }
    if (DRY || opts['dry-run']) {
      console.log(asJson ? JSON.stringify({ ok: true, dry_run: true, action_id: actionId, channel }) : `[dry-run] would run ${actionId} on ${channel}`);
      return;
    }
    const probeFn = opts['probe-cmd'] && opts['reconcile-first'] ? makeProbeFn(opts['probe-cmd'], timeoutSec) : null;
    const res = runIdempotentAction({
      actionId,
      channel,
      kind: opts.kind || 'other',
      target: opts.target || '',
      summary: opts.summary || '',
      payloadText: shellCmd,
      probeFn,
      reconcileFirst: Boolean(opts['reconcile-first']),
      ledgerPath,
      sendFn: () => {
        const { rc, out } = runShell(shellCmd, timeoutSec);
        if (rc === 0) return out || 'rc=0';
        throw new Error(`rc=${rc}: ${out}`);
      },
    });
    if (res.ok) {
      emitFootprintSafe({ source: 'outbound-guard', runId: actionId, chain: ['secret_check', 'outbound_plan', 'outbound_submit'], status: '✓' });
    } else if (res.exitCode === 4) {
      emitFootprintSafe({ source: 'outbound-guard', runId: actionId, chain: ['secret_check', 'outbound_plan', 'outbound_reconcile'], status: '?', errorCode: res.code });
    } else {
      emitFootprintSafe({ source: 'outbound-guard', runId: actionId, chain: ['secret_check', 'outbound_plan', 'outbound_submit'], status: '!', errorCode: 'OUTBOUND_ERR' });
    }
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else if (res.ok) console.log(`OK [${res.stage}] ${actionId} (${res.code})`);
    else console.error(`BLOCKED [${res.code}/${res.stage}] ${actionId}: ${res.reason}`);
    process.exit(res.exitCode);
  }

  if (cmd === 'list') {
    const rows = listActions({ status: opts.status || 'all', kind: opts.kind || '', ledgerPath });
    if (asJson) {
      const enriched = rows.map((r) => ({ ...r, stage: lifecycleStage(r.status) }));
      console.log(JSON.stringify({ ok: true, count: enriched.length, actions: enriched }, null, 2));
    } else if (!rows.length) {
      console.log('Action ledger is empty.');
    } else {
      for (const r of rows) console.log(`- ${r.action_id} [${lifecycleStage(r.status)}/${r.status}] kind=${r.action_kind || 'other'} ch=${r.channel || '-'}`);
    }
    return;
  }

  if (cmd === 'show') {
    const id = positionals[0];
    if (!id) {
      console.error('Usage: outbound-guard.mjs show <action-id> [--json]');
      process.exit(2);
    }
    const row = getAction(id, { ledgerPath });
    if (!row) {
      if (asJson) console.log(JSON.stringify({ ok: false, code: 'NOT_FOUND', action_id: id }));
      else console.error(`Action not found: ${id}`);
      process.exit(1);
    }
    row.stage = lifecycleStage(row.status);
    console.log(JSON.stringify(asJson ? { ok: true, action: row } : row, null, 2));
    return;
  }

  if (cmd === 'reconcile') {
    const id = positionals[0];
    if (!id) {
      console.error('Usage: outbound-guard.mjs reconcile <action-id> (--outcome confirmed|not_sent --evidence <why> | --probe-cmd <cmd>) [--json]');
      process.exit(2);
    }
    const secretCheck = scanText([opts.evidence || '', opts['probe-cmd'] || ''].join('\n'));
    if (secretCheck.blocked) {
      emitFootprintSafe({ source: 'outbound-guard', runId: id, chain: ['secret_check'], status: '!', errorCode: 'SECRET_BLOCKED' });
      if (asJson) console.log(JSON.stringify({ ok: false, code: 'SECRET_BLOCKED', action_id: id, findings: secretCheck.findings }));
      else console.error(`BLOCKED [SECRET_BLOCKED] ${id} (no value echoed): ${formatFindings(secretCheck.findings)}`);
      process.exit(BLOCK_EXIT_CODE);
    }
    let res;
    if (opts['probe-cmd']) {
      res = reconcileWithProbe(id, makeProbeFn(opts['probe-cmd'], timeoutSec), { ledgerPath });
    } else if (opts.outcome && opts.evidence) {
      res = reconcileAction(id, { outcome: opts.outcome, evidence: opts.evidence, ledgerPath });
    } else {
      console.error('Provide --probe-cmd or both --outcome and --evidence.');
      process.exit(2);
    }
    emitFootprintSafe({
      source: 'outbound-guard',
      runId: id,
      chain: ['outbound_reconcile'],
      status: res.ok ? '✓' : res.exitCode === 4 ? '?' : '!',
      errorCode: res.ok ? null : res.exitCode === 4 ? 'PROBE_INCONCLUSIVE' : 'OUTBOUND_ERR',
    });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else if (res.ok) console.log(`RECONCILED [${res.stage}] ${id} -> ${res.action.status}`);
    else console.error(`RECONCILE FAILED [${res.code}]: ${res.reason}`);
    process.exit(res.exitCode);
  }

  console.error('outbound-guard.mjs run | list | show <id> | reconcile <id>');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
