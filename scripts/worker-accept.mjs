#!/usr/bin/env node
// worker-accept：干活会话机器验真收活门禁（零依赖）。
// 检查 [RECEIPT]...[/RECEIPT] 中的声明：文件存在（禁临时路径）、commit 存在且已推远端、未越出声明范围。
// 退出码：0 = PASS，2 = WARN（无任何可验机器证据，纯文字声明），1 = FAIL（缺失/未推/临时路径/越界）。
// 用法：
//   node scripts/worker-accept.mjs check (--dispatch <id> | --receipt-file <path>) [--repo <dir>] [--scope <p1,p2>] [--no-require-pushed] [--json]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isMainModule, orca } from './lib.mjs';

const RECEIPT_RE = /\[RECEIPT\]([\s\S]*?)\[\/RECEIPT\]/i;
const FIELD_RE = /^\s*([A-Za-z][A-Za-z0-9_-]{1,31})\s*[:：](.*)$/;
const KNOWN_KEYS = new Set(['outcome', 'commits', 'files', 'urls', 'items', 'scope_note']);
const EMPTY_VALS = new Set(['', '无', '暂无', 'none', 'null', 'n/a', '-', '—', '未提交', '无提交']);
const BAD_PATH_PREFIXES = ['/tmp/', '/var/tmp/'];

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
    commits: splitGenericTokens(raw.commits || ''),
    files: splitFileTokens(raw.files || ''),
    urls: splitGenericTokens(raw.urls || ''),
    items: splitGenericTokens(raw.items || ''),
    scope_note: String(raw.scope_note || '').trim(),
  };
}

function runGit(repoRoot, args) {
  return spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', timeout: 10_000 });
}

export function verifyReceipt({ receipt, repoRoot = process.cwd(), scopePrefixes = [], requirePushed } = {}) {
  if (!receipt) {
    return { verdict: 'WARN', exitCode: 2, verified: [], failures: [], warnings: ['no [RECEIPT] block found'] };
  }
  const root = resolve(repoRoot);
  const verified = [];
  const failures = [];
  const warnings = [];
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

  for (const sha of receipt.commits || []) {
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
    if (scopes.length) {
      const show = runGit(root, ['show', '--pretty=', '--name-only', sha]);
      const changed = String(show.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const outside = changed.filter((p) => !scopes.some((pref) => p.startsWith(pref)));
      if (outside.length) {
        failures.push(`out-of-scope edits in ${sha}: ${outside.join(', ')}`);
        continue;
      }
    }
    verified.push(`commit:${sha}`);
  }

  for (const u of receipt.urls || []) {
    if (/^https?:\/\//i.test(u)) warnings.push(`url not fetched offline: ${u}`);
  }

  if (failures.length) return { verdict: 'FAIL', exitCode: 1, verified, failures, warnings };
  if (!verified.length) return { verdict: 'WARN', exitCode: 2, verified, failures, warnings: [...warnings, 'no machine-verifiable files or commits'] };
  return { verdict: 'PASS', exitCode: 0, verified, failures, warnings };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (cmd !== 'check') {
    console.error('Usage: worker-accept.mjs check (--dispatch <id> | --receipt-file <path>) [--repo <dir>] [--scope <p1,p2>] [--no-require-pushed] [--json]');
    process.exit(2);
  }
  const dispatch = opt('--dispatch');
  const receiptFile = opt('--receipt-file');
  const repo = opt('--repo') || process.cwd();
  const scopeRaw = opt('--scope');
  const scopePrefixes = scopeRaw ? scopeRaw.split(/[,，]+/).map((s) => s.trim()).filter(Boolean) : [];
  const requirePushed = args.includes('--no-require-pushed') ? false : undefined;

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
  const res = verifyReceipt({ receipt, repoRoot: repo, scopePrefixes, requirePushed });
  if (args.includes('--json')) {
    console.log(JSON.stringify({ receipt, ...res }, null, 2));
  } else {
    console.log(`${res.verdict}: verified=${res.verified.length}, failures=${res.failures.length}`);
    for (const v of res.verified) console.log(`  ok   ${v}`);
    for (const f of res.failures) console.log(`  fail ${f}`);
    for (const w of res.warnings) console.log(`  warn ${w}`);
  }
  process.exit(res.exitCode);
}

if (isMainModule(import.meta.url)) main();
