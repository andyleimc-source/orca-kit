#!/usr/bin/env node
// worker-accept：干活会话机器验真收活门禁（零依赖）。
// 校验 [RECEIPT]...[/RECEIPT]：文件存在（禁临时路径）、commit 存在且已推远端、未越出声明范围、
// 智能识别合并提交对比父提交（upstream-into-branch 取 p2，feature-into-main 取 p1）、
// 基准测试防篡改（M/D 已有测试默认 FAIL，新增 A 放行）、共享主线脏文件隔离、历史同错停滞检测。
// 退出码：0 = PASS，2 = WARN（无任何可验机器证据），1 = FAIL。
// 用法：
//   node scripts/worker-accept.mjs check (--dispatch <id> | --receipt-file <path>)
//     [--repo <dir>] [--scope <p1,p2>] [--base-ref <ref>] [--check-worktree]
//     [--allow-base-test-edit] [--no-require-pushed] [--record] [--history <path>] [--json]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { STATE_DIR, isMainModule, orca } from './lib.mjs';
import { emitFootprintSafe } from './rearview.mjs';

const RECEIPT_RE = /\[RECEIPT\]([\s\S]*?)\[\/RECEIPT\]/i;
const FIELD_RE = /^\s*([A-Za-z][A-Za-z0-9_-]{1,31})\s*[:：](.*)$/;
const KNOWN_KEYS = new Set(['outcome', 'commits', 'files', 'urls', 'items', 'scope_note', 'rejected', 'unverified']);
const EMPTY_VALS = new Set(['', '无', '暂无', 'none', 'null', 'n/a', '-', '—', '未提交', '无提交']);
const BAD_PATH_PREFIXES = ['/tmp/', '/var/tmp/'];
const HEX_SHA_RE = /^[0-9a-f]{7,40}$/i;
const TEST_FILE_RE = /(\.test\.|\.spec\.|(^|\/)test_[^/]+\.py$|_test\.go$|(^|\/)__tests__\/|(^|\/)tests?\/)/i;

const UPSTREAM_MERGE_SUBJECT_PATTERNS = [
  /^Merge\s+remote-tracking\s+branch\s+(['"])(?:refs\/remotes\/)?[A-Za-z0-9._-]+\/(?:main|master)\1(?:\s+into\s+.+)?$/i,
  /^Merge\s+branch\s+(['"])(?:main|master)\1(?:\s+of\s+.+?)?(?:\s+into\s+.+)?$/i,
  /^\[sync\]\s+merge\s+(?:refs\/remotes\/)?[A-Za-z0-9._-]+\/(?:main|master)$/i,
  /^Merge\s+(?:refs\/remotes\/)?[A-Za-z0-9._-]+\/(?:main|master)(?:\s+into\s+.+)?$/i,
];

function splitLineCommas(line) {
  const parts = [];
  let buf = '';
  let quote = null;
  for (const ch of line) {
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === '`') {
      quote = ch;
      buf += ch;
    } else if (ch === "'" && (!buf || /[\s,，]/.test(buf[buf.length - 1]))) {
      quote = ch;
      buf += ch;
    } else if (ch === ',' || ch === '，') {
      parts.push(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (quote) return line.split(/[,，]+/);
  if (buf) parts.push(buf);
  return parts;
}

function cleanToken(raw) {
  let s = String(raw || '').trim().replace(/^[-*•·]\s+/, '').trim();
  if (!s || EMPTY_VALS.has(s.toLowerCase()) || s.startsWith('<')) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) || (s.startsWith('`') && s.endsWith('`'))) {
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/[.,;:!?)）】》」』、，。；：]+$/, '').trim();
  if (!s || EMPTY_VALS.has(s.toLowerCase())) return '';
  return s;
}

export function splitFileTokens(raw) {
  const text = String(raw || '').trim();
  if (!text || EMPTY_VALS.has(text.toLowerCase())) return [];
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    for (const part of splitLineCommas(trimmed)) {
      const tok = cleanToken(part);
      if (tok) out.push(tok);
    }
  }
  return out;
}

export function parseCommitTokens(raw) {
  const text = String(raw || '').trim();
  if (!text || EMPTY_VALS.has(text.toLowerCase())) return [];
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim().replace(/^[-*•·]\s+/, '').trim();
    if (!line || EMPTY_VALS.has(line.toLowerCase())) continue;
    // Strip inline parenthetical notes and trailing em-dash/en-dash prose notes.
    line = line.replace(/\([^)]*\)|（[^）]*）/g, ' ').replace(/\s+(?:—|–|--)\s+.*$/, '').trim();
    const parts = line.split(/[,，\s]+/).map(cleanToken).filter(Boolean);
    const shas = parts.filter((p) => HEX_SHA_RE.test(p));
    if (shas.length) {
      for (const s of shas) if (!out.includes(s)) out.push(s);
    } else if (parts.length) {
      // Keep non-SHA bogus token so callers still detect invalid commit claims.
      const fallback = parts[0];
      if (!out.includes(fallback)) out.push(fallback);
    }
  }
  return out;
}

function splitGenericTokens(raw) {
  const out = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    for (const part of line.split(/[,，\s]+/)) {
      const tok = cleanToken(part);
      if (tok) out.push(tok);
    }
  }
  return out;
}

export function parseReceipt(text) {
  const m = String(text || '').match(RECEIPT_RE);
  if (!m) return null;
  const raw = {};
  let currentKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const fm = line.match(FIELD_RE);
    if (fm && KNOWN_KEYS.has(fm[1].toLowerCase())) {
      currentKey = fm[1].toLowerCase();
      raw[currentKey] = fm[2].trim();
    } else if (currentKey && line.trim()) {
      raw[currentKey] = raw[currentKey] ? `${raw[currentKey]}\n${line.trim()}` : line.trim();
    }
  }
  return {
    outcome: cleanToken(raw.outcome || ''),
    commits: parseCommitTokens(raw.commits || ''),
    files: splitFileTokens(raw.files || ''),
    urls: splitGenericTokens(raw.urls || ''),
    items: splitGenericTokens(raw.items || ''),
    scope_note: String(raw.scope_note || '').trim(),
    rejected: String(raw.rejected || '').trim(),
    unverified: String(raw.unverified || '').trim(),
  };
}

export function isTestFile(relPath) {
  return TEST_FILE_RE.test(String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, ''));
}

export function isIsolatedWorktree(repoRoot) {
  try {
    return statSync(join(resolve(repoRoot), '.git')).isFile();
  } catch {
    return false;
  }
}

function runGit(repoRoot, args) {
  return spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', timeout: 10_000 });
}

function isAncestor(repoRoot, anc, desc) {
  return runGit(repoRoot, ['merge-base', '--is-ancestor', anc, desc]).status === 0;
}

function resolveCommitFullSha(repoRoot, sha) {
  const r = runGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]);
  return r.status === 0 ? String(r.stdout || '').trim() : null;
}

function detectBaseRef(repoRoot, override) {
  if (override) {
    return runGit(repoRoot, ['rev-parse', '--verify', '--quiet', override]).status === 0 ? override : null;
  }
  for (const cand of ['origin/main', 'origin/master', 'main', 'master']) {
    if (runGit(repoRoot, ['rev-parse', '--verify', '--quiet', cand]).status === 0) return cand;
  }
  return null;
}

function isUpstreamMergeSubject(subject, effBase) {
  const s = String(subject || '').trim();
  if (!s) return false;
  if (UPSTREAM_MERGE_SUBJECT_PATTERNS.some((re) => re.test(s))) return true;
  if (effBase) {
    const esc = String(effBase).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`^\\[sync\\]\\s+merge\\s+${esc}$`, 'i').test(s)) return true;
    if (new RegExp(`^Merge\\s+remote-tracking\\s+branch\\s+(['"])(?:refs\\/remotes\\/)?${esc}\\1(?:\\s+into\\s+.+)?$`, 'i').test(s)) return true;
    if (new RegExp(`^Merge\\s+branch\\s+(['"])${esc}\\1(?:\\s+of\\s+.+?)?(?:\\s+into\\s+.+)?$`, 'i').test(s)) return true;
    if (new RegExp(`^Merge\\s+(?:refs\\/remotes\\/)?${esc}(?:\\s+into\\s+.+)?$`, 'i').test(s)) return true;
  }
  return false;
}

export function selectCommitDiffParent(repoRoot, sha, { peerShas = [], baseRef = null } = {}) {
  const pr = runGit(repoRoot, ['show', '-s', '--format=%P', sha]);
  if (pr.status !== 0) return null;
  const parents = String(pr.stdout || '').trim().split(/\s+/).filter(Boolean);
  if (!parents.length) return null;
  if (parents.length === 1 || parents.length > 2) return parents[0];
  const [p1, p2] = parents;

  // 0) Degenerate / anti-spoof guard: if p1 is ancestor of p2, keep p1.
  if (isAncestor(repoRoot, p1, p2)) return p1;

  // 1) Ancestor topology against base ref (before merging into base).
  const effBase = detectBaseRef(repoRoot, baseRef);
  if (effBase) {
    const p1InBase = isAncestor(repoRoot, p1, effBase);
    const p2InBase = isAncestor(repoRoot, p2, effBase);
    if (p2InBase && !p1InBase) return p2;
    if (p1InBase && !p2InBase) return p1;
  }

  // 2) Peer commits from the same receipt.
  const selfFull = resolveCommitFullSha(repoRoot, sha);
  if (Array.isArray(peerShas) && peerShas.length) {
    let hasP1Only = false;
    let hasP2Only = false;
    for (const peer of peerShas) {
      const peerFull = resolveCommitFullSha(repoRoot, peer);
      if (!peerFull || peerFull === selfFull) continue;
      const onP1 = isAncestor(repoRoot, peerFull, p1);
      const onP2 = isAncestor(repoRoot, peerFull, p2);
      if (onP1 && !onP2) hasP1Only = true;
      else if (onP2 && !onP1) hasP2Only = true;
    }
    if (hasP1Only && !hasP2Only) return p2;
    if (hasP2Only && !hasP1Only) return p1;
  }

  // 3) Upstream-into-branch merge subject fallback.
  const sub = String(runGit(repoRoot, ['show', '-s', '--format=%s', sha]).stdout || '').trim();
  if (isUpstreamMergeSubject(sub, effBase)) return p2;

  // 4) Default: first-parent semantics.
  return p1;
}

export function getCommitChangedEntries(repoRoot, sha, opts = {}) {
  const parent = selectCommitDiffParent(repoRoot, sha, opts);
  const args = parent
    ? ['diff-tree', '--no-commit-id', '--name-status', '-r', parent, sha]
    : ['diff-tree', '--no-commit-id', '--name-status', '-r', '--root', sha];
  const r = runGit(repoRoot, args);
  if (r.status !== 0) return [];
  const entries = [];
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    const status = String(cols[0] || '').trim().charAt(0).toUpperCase();
    const filePath = cols[cols.length - 1]?.trim();
    if (status && filePath) entries.push({ status, path: filePath.replace(/\\/g, '/') });
  }
  return entries;
}

function getWorktreeEntries(repoRoot) {
  const r = runGit(repoRoot, ['status', '--porcelain=v1']);
  if (r.status !== 0) return [];
  const out = [];
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    let p = line.slice(3).trim();
    if (p.includes(' -> ')) p = p.split(' -> ').pop().trim();
    if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
    const status = xy.includes('?') || xy.includes('A') ? 'A' : xy.includes('D') ? 'D' : 'M';
    if (p) out.push({ status, path: p.replace(/\\/g, '/') });
  }
  return out;
}

function declaredRelSet(files, repoRoot) {
  const root = resolve(repoRoot);
  const set = new Set();
  for (const f of files || []) {
    const clean = String(f || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!clean) continue;
    if (isAbsolute(clean)) {
      const rel = relative(root, resolve(clean)).replace(/\\/g, '/');
      if (rel && !rel.startsWith('..')) set.add(rel);
    } else {
      set.add(clean);
    }
  }
  return set;
}

export function computeErrorSignature(failures) {
  const list = (failures || []).map((f) => String(f || '').replace(/[0-9a-f]{7,40}/gi, '<sha>').trim()).filter(Boolean).sort();
  if (!list.length) return '';
  return createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 12);
}

export function getAcceptHistoryPath(override) {
  return resolve(override || process.env.ORCA_KIT_ACCEPT_HISTORY || join(STATE_DIR, 'worker-accept-history.jsonl'));
}

export function recordAcceptHistory(entry, historyPath) {
  const target = getAcceptHistoryPath(historyPath);
  mkdirSync(dirname(target), { recursive: true });
  const row = { ts: new Date().toISOString(), ...entry };
  appendFileSync(target, `${JSON.stringify(row)}\n`, 'utf8');
  return row;
}

export function checkRepeatStall(historyPath, errorSignature, { threshold = 2, lookback = 20 } = {}) {
  if (!errorSignature) return { stalled: false, count: 0 };
  const target = getAcceptHistoryPath(historyPath);
  if (!existsSync(target)) return { stalled: false, count: 0 };
  const lines = readFileSync(target, 'utf8').split(/\r?\n/).filter(Boolean).slice(-lookback);
  let count = 0;
  for (const ln of lines) {
    try {
      const row = JSON.parse(ln);
      if (row.error_signature === errorSignature) count += 1;
    } catch {
      continue;
    }
  }
  return { stalled: count >= threshold, count };
}

export function verifyReceipt({
  receipt,
  repoRoot = process.cwd(),
  scopePrefixes = [],
  requirePushed,
  allowBaseTestEdit = false,
  checkWorktree = false,
  baseRef = null,
} = {}) {
  if (!receipt) {
    return { verdict: 'WARN', exitCode: 2, verified: [], failures: [], warnings: ['no [RECEIPT] block found'], ignored_shared_main_dirty: [], error_signature: '' };
  }
  const root = resolve(repoRoot);
  const verified = [];
  const failures = [];
  const warnings = [];
  const ignoredSharedMainDirty = [];
  const scopes = (scopePrefixes || []).map((s) => String(s).trim().replace(/^\.\//, '')).filter(Boolean);

  for (const f of receipt.files || []) {
    if (BAD_PATH_PREFIXES.some((p) => f.startsWith(p))) {
      failures.push(`temporary path not accepted: ${f}`);
      continue;
    }
    const abs = isAbsolute(f) ? f : join(root, f);
    if (existsSync(abs)) verified.push(`file:${f}`);
    else failures.push(`missing file: ${f}`);
  }

  let hasOrigin = false;
  if ((receipt.commits || []).length) {
    const rm = runGit(root, ['remote', 'get-url', 'origin']);
    hasOrigin = rm.status === 0 && Boolean(String(rm.stdout || '').trim());
  }
  const mustBePushed = requirePushed ?? hasOrigin;
  const peerShas = receipt.commits || [];

  for (const sha of peerShas) {
    const cat = runGit(root, ['cat-file', '-e', `${sha}^{commit}`]);
    if (cat.status !== 0) {
      failures.push(`commit not found: ${sha}`);
      continue;
    }
    if (mustBePushed) {
      const br = runGit(root, ['branch', '-r', '--contains', sha]);
      if (br.status !== 0 || !String(br.stdout || '').trim()) {
        failures.push(`unpushed local-only commit: ${sha}`);
        continue;
      }
    }
    const entries = getCommitChangedEntries(root, sha, { peerShas, baseRef });
    if (scopes.length) {
      const outside = entries.map((e) => e.path).filter((p) => !scopes.some((pref) => p.startsWith(pref)));
      if (outside.length) {
        failures.push(`out-of-scope edits in ${sha}: ${outside.join(', ')}`);
        continue;
      }
    }
    if (!allowBaseTestEdit) {
      const tampered = entries.filter((e) => (e.status === 'M' || e.status === 'D') && isTestFile(e.path));
      if (tampered.length) {
        for (const t of tampered) failures.push(`[BASE TEST EDITED]: ${t.path}`);
        continue;
      }
    }
    verified.push(`commit:${sha}`);
  }

  if (checkWorktree && existsSync(join(root, '.git'))) {
    const isolated = isIsolatedWorktree(root);
    const declared = isolated ? null : declaredRelSet(receipt.files, root);
    for (const entry of getWorktreeEntries(root)) {
      if (!isolated && !declared.has(entry.path)) {
        ignoredSharedMainDirty.push(entry.path);
        continue;
      }
      if (scopes.length && !scopes.some((pref) => entry.path.startsWith(pref))) {
        failures.push(`out-of-scope worktree edit: ${entry.path}`);
      }
      if (!allowBaseTestEdit && (entry.status === 'M' || entry.status === 'D') && isTestFile(entry.path)) {
        failures.push(`[BASE TEST EDITED]: ${entry.path}`);
      }
    }
  }

  for (const u of receipt.urls || []) {
    if (/^https?:\/\//i.test(u)) warnings.push(`url not fetched offline: ${u}`);
  }

  const error_signature = computeErrorSignature(failures);
  if (failures.length) {
    return { verdict: 'FAIL', exitCode: 1, verified, failures, warnings, ignored_shared_main_dirty: ignoredSharedMainDirty, error_signature };
  }
  if (!verified.length) {
    return { verdict: 'WARN', exitCode: 2, verified, failures, warnings: [...warnings, 'no machine-verifiable files or commits'], ignored_shared_main_dirty: ignoredSharedMainDirty, error_signature: '' };
  }
  return { verdict: 'PASS', exitCode: 0, verified, failures, warnings, ignored_shared_main_dirty: ignoredSharedMainDirty, error_signature: '' };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (cmd !== 'check') {
    console.error('Usage: worker-accept.mjs check (--dispatch <id> | --receipt-file <path>) [--repo <dir>] [--scope <p1,p2>] [--base-ref <ref>] [--check-worktree] [--allow-base-test-edit] [--no-require-pushed] [--record] [--history <path>] [--json]');
    process.exit(2);
  }
  const dispatch = opt('--dispatch');
  const receiptFile = opt('--receipt-file');
  const repo = opt('--repo') || process.cwd();
  const scopeRaw = opt('--scope');
  const scopePrefixes = scopeRaw ? scopeRaw.split(/[,，]+/).map((s) => s.trim()).filter(Boolean) : [];
  const requirePushed = args.includes('--no-require-pushed') ? false : undefined;
  const allowBaseTestEdit = args.includes('--allow-base-test-edit');
  const checkWorktree = args.includes('--check-worktree');
  const baseRef = opt('--base-ref') || null;
  const historyPath = opt('--history') || undefined;

  let text = '';
  if (receiptFile) {
    text = readFileSync(receiptFile, 'utf8');
  } else if (dispatch) {
    const out = orca(['orchestration', 'worker-read', '--dispatch', dispatch], { allowFail: true });
    text = String(out || '');
  } else {
    console.error('Specify --dispatch <id> or --receipt-file <path>');
    process.exit(2);
  }

  const receipt = parseReceipt(text);
  const res = verifyReceipt({ receipt, repoRoot: repo, scopePrefixes, requirePushed, allowBaseTestEdit, checkWorktree, baseRef });
  const runId = dispatch || `accept-${Date.now()}`;
  let repeatStall = { stalled: false, count: 0 };

  if (args.includes('--record')) {
    recordAcceptHistory({ dispatch: dispatch || null, verdict: res.verdict, error_signature: res.error_signature, failures: res.failures }, historyPath);
    if (res.error_signature) repeatStall = checkRepeatStall(historyPath, res.error_signature);
  }

  const errCode = res.verdict === 'PASS'
    ? null
    : repeatStall.stalled
      ? 'STALL_REPEAT'
      : res.failures.some((f) => f.includes('[BASE TEST EDITED]'))
        ? 'BASE_TEST_EDITED'
        : res.failures.some((f) => f.includes('out-of-scope'))
          ? 'SCOPE_VIOLATION'
          : res.failures.some((f) => f.includes('unpushed'))
            ? 'UNPUSHED_COMMIT'
            : res.verdict === 'WARN'
              ? 'ACCEPT_WARN'
              : 'ACCEPT_FAIL';
  emitFootprintSafe({
    source: 'worker-accept',
    runId,
    chain: ['accept_parse', 'accept_git', 'accept_scope', 'accept_base_test', 'accept_verdict'],
    status: res.verdict === 'PASS' ? '✓' : res.verdict === 'WARN' ? '?' : '!',
    errorCode: errCode,
  });

  if (args.includes('--json')) {
    console.log(JSON.stringify({ receipt, ...res, repeat_stall: repeatStall }, null, 2));
  } else {
    console.log(`${res.verdict}: verified=${res.verified.length}, failures=${res.failures.length}`);
    for (const v of res.verified) console.log(`  ok   ${v}`);
    for (const f of res.failures) console.log(`  fail ${f}`);
    for (const w of res.warnings) console.log(`  warn ${w}`);
    if (repeatStall.stalled) console.log(`  warn repeat stall detected (signature ${res.error_signature} seen ${repeatStall.count} times)`);
  }
  process.exit(res.exitCode);
}

if (isMainModule(import.meta.url)) main();
