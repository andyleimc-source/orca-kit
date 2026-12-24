#!/usr/bin/env node
// trust-ladder：渐进自治信任梯子（L0 永久先批 / L1 默认先批 / L2 留痕免批 + 1 错即降级）。
// 子命令：
//   list [--json]
//   eval <spec.json|-> [--json]                   命中已生效 L2 返回退出码 4，否则 0
//   activate <rule-id> [--by <owner>] [--dry-run]
//   demote <rule-id> --reason <why> [--dry-run]
//   log --rule <id> --summary <text> [--code Txx]
//   audit [--days 7] [--json]
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRY, STATE_DIR, atomicWriteJson, isMainModule, langOf, loadConfig, today } from './lib.mjs';

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DISALLOWED_INTERNAL_CHANNEL_RE = /WhatsApp|\bWAB\b|WeChat|微信|Slack|Email|邮件|LinkedIn|Twitter|\bDM\b|私信|公屏/i;

export function getPolicyPath() {
  return process.env.ORCA_KIT_TRUST_POLICY || join(STATE_DIR, 'trust-ladder.json');
}

export function getTrustLogPath() {
  return process.env.ORCA_KIT_TRUST_LOG || join(STATE_DIR, 'trust-ladder-log.jsonl');
}

function defaultTemplatePath(en = false) {
  return join(SRC_ROOT, 'templates', en ? 'trust-ladder.en.json' : 'trust-ladder.json');
}

export function loadTrustPolicy({ policyPath, en = false } = {}) {
  const target = policyPath || getPolicyPath();
  if (existsSync(target)) {
    return JSON.parse(readFileSync(target, 'utf8'));
  }
  const tpl = defaultTemplatePath(en);
  return JSON.parse(readFileSync(tpl, 'utf8'));
}

function collectText(spec) {
  const parts = [spec?.title || '', spec?.summary || ''];
  for (const ev of spec?.evidence || []) parts.push(ev?.label || '', ev?.text || '');
  const replies = spec?.reply ? [].concat(spec.reply) : [];
  for (const r of replies) parts.push(r?.to || '', r?.text || '');
  return parts.filter(Boolean).join('\n');
}

function collectReplyText(spec) {
  const replies = spec?.reply ? [].concat(spec.reply) : [];
  return replies.map((r) => `${r?.to || ''}\n${r?.text || ''}`).join('\n');
}

function collectChannelText(spec) {
  const msgChannels = (spec?.messages || []).map((m) => m?.channel || '');
  const replies = spec?.reply ? [].concat(spec.reply) : [];
  const replyTos = replies.map((r) => r?.to || '');
  return [...msgChannels, ...replyTos].filter(Boolean).join('\n');
}

function firstMatch(patterns, text) {
  for (const pat of patterns || []) {
    try {
      if (new RegExp(pat, 'i').test(text)) return pat;
    } catch {
      continue;
    }
  }
  return null;
}

export function evaluateCardTrust(spec, policy) {
  let pol = policy;
  if (!pol) {
    try {
      pol = loadTrustPolicy();
    } catch {
      return { decision: 'approve', reason: 'policy unreadable; default approval-first' };
    }
  }

  const fullText = collectText(spec);
  const replyText = collectReplyText(spec);
  const channelText = collectChannelText(spec);
  const cardType = String(spec?.type || '').trim();
  const titleAndSummary = `${spec?.title || ''}\n${spec?.summary || ''}`;

  const l0Hit = firstMatch(pol.l0_never_auto || [], fullText);
  if (l0Hit) {
    return { decision: 'must_approve', matched: l0Hit, reason: `L0 protected pattern "${l0Hit}" requires human approval` };
  }

  const extPatterns = pol.external_channel_patterns || [];
  for (const rule of pol.rules || []) {
    if (rule.status !== 'active') continue;
    const types = rule.card_types || [];
    if (types.length && !types.includes(cardType)) continue;
    if (rule.scope && rule.scope !== 'all' && spec?.scope && spec.scope !== rule.scope) continue;
    if (Array.isArray(rule.require_channels) && rule.require_channels.length) {
      if (!channelText.trim()) continue;
      if (DISALLOWED_INTERNAL_CHANNEL_RE.test(channelText)) continue;
      const chHit = rule.require_channels.some((c) => c && channelText.toLowerCase().includes(String(c).toLowerCase()));
      if (!chHit) continue;
    }
    if (rule.require_internal_only) {
      if (cardType === '回消息' || cardType.toLowerCase() === 'reply') continue;
      if (replyText.trim() && firstMatch(extPatterns, replyText)) continue;
    }
    const patHit = firstMatch(rule.match_patterns || [], titleAndSummary);
    if (patHit) {
      return { decision: 'auto_execute', rule, matched: patHit, reason: `matched active L2 rule ${rule.id}` };
    }
  }

  return { decision: 'approve', reason: 'L1 default approval-first' };
}

export function activateRule(policy, id, by = 'owner', dateStr) {
  const next = structuredClone(policy);
  const rule = (next.rules || []).find((r) => r.id === id);
  if (!rule) throw new Error(`rule not found: ${id}`);
  rule.status = 'active';
  rule.authorized_by = by;
  rule.authorized_at = dateStr || new Date().toISOString().slice(0, 10);
  next.updated_at = rule.authorized_at;
  return { policy: next, rule };
}

export function demoteRule(policy, id, reason, dateStr) {
  const next = structuredClone(policy);
  const rule = (next.rules || []).find((r) => r.id === id);
  if (!rule) throw new Error(`rule not found: ${id}`);
  const day = dateStr || new Date().toISOString().slice(0, 10);
  rule.status = 'demoted';
  rule.demote_history = Array.isArray(rule.demote_history) ? rule.demote_history : [];
  rule.demote_history.push({ date: day, reason: String(reason || 'manual demote') });
  next.updated_at = day;
  return { policy: next, rule };
}

export function appendTrustAudit(entry, logPath) {
  const target = logPath || getTrustLogPath();
  mkdirSync(dirname(target), { recursive: true });
  const row = { ts: new Date().toISOString(), ...entry };
  appendFileSync(target, `${JSON.stringify(row)}\n`, 'utf8');
  return row;
}

export function summarizeTrustAudit(logPath, days = 7, nowMs = Date.now()) {
  const target = logPath || getTrustLogPath();
  if (!existsSync(target)) return { days, total: 0, by_rule: {}, entries: [] };
  const cutoff = nowMs - days * 86400_000;
  const entries = [];
  const byRule = {};
  for (const line of readFileSync(target, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      const ts = Date.parse(row.ts || '');
      if (Number.isFinite(ts) && ts < cutoff) continue;
      entries.push(row);
      const rid = row.rule || 'unknown';
      byRule[rid] = (byRule[rid] || 0) + 1;
    } catch {
      continue;
    }
  }
  return { days, total: entries.length, by_rule: byRule, entries };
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
  const policyPath = getPolicyPath();
  const todayStr = today(cfg.timezone);

  if (cmd === 'list') {
    const pol = loadTrustPolicy({ policyPath, en });
    if (args.includes('--json')) {
      console.log(JSON.stringify(pol, null, 2));
      return;
    }
    for (const r of pol.rules || []) {
      console.log(`[${r.status}] ${r.id} — ${r.title}`);
    }
    return;
  }

  if (cmd === 'eval') {
    const src = args.find((a) => !a.startsWith('--'));
    const spec = JSON.parse(readFileSync(!src || src === '-' ? 0 : src, 'utf8'));
    const res = evaluateCardTrust(spec, loadTrustPolicy({ policyPath, en }));
    if (args.includes('--json')) console.log(JSON.stringify(res, null, 2));
    else console.log(`${res.decision}: ${res.reason}`);
    process.exit(res.decision === 'auto_execute' ? 4 : 0);
  }

  if (cmd === 'activate') {
    const id = args.find((a) => !a.startsWith('--'));
    if (!id) {
      console.error('Usage: trust-ladder.mjs activate <rule-id> [--by <owner>] [--dry-run]');
      process.exit(2);
    }
    const { policy, rule } = activateRule(loadTrustPolicy({ policyPath, en }), id, opt('--by') || cfg.owner || 'owner', todayStr);
    if (!DRY) atomicWriteJson(policyPath, policy);
    console.log(`${DRY ? '[dry-run] ' : ''}${en ? 'Activated' : '已启用'} ${rule.id}`);
    return;
  }

  if (cmd === 'demote') {
    const id = args.find((a) => !a.startsWith('--'));
    const reason = opt('--reason');
    if (!id || !reason) {
      console.error('Usage: trust-ladder.mjs demote <rule-id> --reason <why> [--dry-run]');
      process.exit(2);
    }
    const { policy, rule } = demoteRule(loadTrustPolicy({ policyPath, en }), id, reason, todayStr);
    if (!DRY) atomicWriteJson(policyPath, policy);
    console.log(`${DRY ? '[dry-run] ' : ''}${en ? 'Demoted' : '已降级'} ${rule.id}: ${reason}`);
    return;
  }

  if (cmd === 'log') {
    const rule = opt('--rule');
    const summary = opt('--summary');
    if (!rule || !summary) {
      console.error('Usage: trust-ladder.mjs log --rule <id> --summary <text> [--code Txx]');
      process.exit(2);
    }
    const row = appendTrustAudit({ rule, summary, code: opt('--code') || null });
    console.log(JSON.stringify(row));
    return;
  }

  if (cmd === 'audit') {
    const days = Number(opt('--days') ?? 7);
    const res = summarizeTrustAudit(getTrustLogPath(), days);
    if (args.includes('--json')) console.log(JSON.stringify(res, null, 2));
    else console.log(en ? `Trust audit (${days}d): ${res.total} auto-executed run(s)` : `信任梯子审计（近 ${days} 天）：自动执行 ${res.total} 次`);
    return;
  }

  console.error('trust-ladder.mjs list | eval <spec.json|-> | activate <id> | demote <id> --reason <why> | log | audit');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
