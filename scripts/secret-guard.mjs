#!/usr/bin/env node
// secret-guard：出站真实密钥硬拦截（正则高危模式 + 本地真实密钥比对，严格零回显，零依赖）。
// 硬红线：
//   1. 命中任何正则或本地真实密钥（~/.secrets/*.env 与单值 *.txt，realpath 去重）立即返回退出码 6。
//   2. findings 与 CLI 输出仅报规则名（rule:<name>）或来源名（env:<file>:<KEY> / file:<file>），严禁回显或切片任何密钥字符。
// 用法：
//   node scripts/secret-guard.mjs (--stdin | --file <path>) [--dirs <d1:d2>] [--json]
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, extname, join, resolve } from 'node:path';
import { HOME, isMainModule } from './lib.mjs';

export const BLOCK_EXIT_CODE = 6;

const MIN_SECRET_LEN = 12;
const MAX_ENV_BYTES = 256 * 1024;
const MAX_TXT_BYTES = 64 * 1024;

export const REGEX_RULES = [
  ['sk_api_key', /(?<![A-Za-z0-9_-])sk-(?:proj-|live-|test-|ant-|or-v1-)?[A-Za-z0-9_-]{16,}/],
  ['ghp_token', /(?<![A-Za-z0-9_])ghp_[A-Za-z0-9]{20,}/],
  ['github_pat_token', /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{20,}/],
  ['github_token', /(?<![A-Za-z0-9_])gh[ousr]_[A-Za-z0-9]{20,}/],
  ['slack_token', /(?<![A-Za-z0-9_-])xox[bpas]-[A-Za-z0-9-]{10,}/],
  ['aws_access_key', /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/],
  ['google_api_key', /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/],
  ['pem_private_key', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  ['tailscale_authkey', /(?<![A-Za-z0-9_-])tskey-auth-[A-Za-z0-9_-]{16,}/],
];

const METADATA_KEY_SUFFIXES = new Set([
  'EMAIL', 'USER', 'USERNAME', 'HOST', 'PORT', 'URL', 'ENDPOINT', 'BUCKET',
  'PATH', 'ALIAS', 'NOTE', 'NAME', 'SSID', 'LAN', 'SNI', 'FLOW', 'FP',
  'SERVER', 'COUNTRY', 'DEVICE', 'SITE', 'BIRTHDAY', 'EXPIRES', 'ORDER_ID',
  'AUTO_RENEW', 'COST_USD', 'ACCOUNT', 'PHONE',
]);

const STRONG_SECRET_KEY_RE = /(?:SECRET|TOKEN|PASS|KEY|AUTH|CRED|PASSPHRASE)/i;
const PLAIN_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PLAIN_URL_RE = /^https?:\/\/[^@\s]+$/i;
const PLAIN_PATH_RE = /^(?:~|\/)[A-Za-z0-9._/@+\-]+$/;
const PLAIN_IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/;

function expandHome(p) {
  const s = String(p || '').trim();
  if (s === '~') return HOME;
  if (s.startsWith('~/') || s.startsWith('~\\')) return join(HOME, s.slice(2));
  return s;
}

export function defaultSecretDirs() {
  const raw = process.env.ORCA_KIT_SECRET_DIRS !== undefined
    ? process.env.ORCA_KIT_SECRET_DIRS
    : process.env.SECRET_GUARD_DIRS;
  if (raw !== undefined) {
    if (!raw.trim()) return [];
    return raw.split(delimiter).map((s) => s.trim()).filter(Boolean).map(expandHome);
  }
  return [join(HOME, '.secrets'), join(HOME, '.claude', 'secrets')];
}

function isMetadataKey(key) {
  const up = String(key || '').trim().toUpperCase();
  if (STRONG_SECRET_KEY_RE.test(up)) return false;
  if (METADATA_KEY_SUFFIXES.has(up)) return true;
  for (const suf of METADATA_KEY_SUFFIXES) {
    if (up.endsWith(`_${suf}`)) return true;
  }
  return false;
}

function isIgnorableValue(val) {
  if (val.length < MIN_SECRET_LEN) return true;
  if (PLAIN_EMAIL_RE.test(val)) return true;
  if (PLAIN_URL_RE.test(val)) return true;
  if (PLAIN_PATH_RE.test(val) && (val.slice(1).includes('/') || val.startsWith('~/'))) return true;
  if (PLAIN_IPV4_RE.test(val)) return true;
  return false;
}

export function loadLocalSecrets(dirs) {
  const scanDirs = dirs === undefined ? defaultSecretDirs() : dirs;
  const seenRealDirs = new Set();
  const seenValues = new Set();
  const entries = [];

  for (const d of scanDirs || []) {
    if (!d) continue;
    let realD;
    try {
      realD = realpathSync(expandHome(d));
      if (!statSync(realD).isDirectory()) continue;
    } catch {
      continue;
    }
    if (seenRealDirs.has(realD)) continue;
    seenRealDirs.add(realD);

    let names;
    try {
      names = readdirSync(realD).sort();
    } catch {
      continue;
    }

    for (const name of names) {
      const fp = join(realD, name);
      let st;
      try {
        st = statSync(fp);
        if (!st.isFile()) continue;
      } catch {
        continue;
      }
      const ext = extname(name);
      if (ext === '.env' && st.size <= MAX_ENV_BYTES) {
        let raw;
        try {
          raw = readFileSync(fp, 'utf8');
        } catch {
          continue;
        }
        for (const line of raw.split(/\r?\n/)) {
          const s = line.trim();
          if (!s || s.startsWith('#') || !s.includes('=')) continue;
          const eq = s.indexOf('=');
          let key = s.slice(0, eq).trim();
          if (key.startsWith('export ')) key = key.slice(7).trim();
          if (!key || isMetadataKey(key)) continue;
          let val = s.slice(eq + 1).trim();
          if (val.length >= 2 && val[0] === val[val.length - 1] && (val[0] === '"' || val[0] === "'")) {
            val = val.slice(1, -1);
          }
          if (isIgnorableValue(val)) continue;
          const source = `env:${name}:${key}`;
          const dedupeKey = `${source}\0${val}`;
          if (!seenValues.has(dedupeKey)) {
            seenValues.add(dedupeKey);
            entries.push([source, val]);
          }
        }
      } else if (ext === '.txt' && st.size <= MAX_TXT_BYTES) {
        let raw;
        try {
          raw = readFileSync(fp, 'utf8');
        } catch {
          continue;
        }
        const lines = raw.split(/\r?\n/).map((ln) => ln.trim()).filter((ln) => ln && !ln.startsWith('#'));
        if (lines.length !== 1) continue;
        const val = lines[0];
        if (/\s/.test(val) || isIgnorableValue(val)) continue;
        const source = `file:${name}`;
        const dedupeKey = `${source}\0${val}`;
        if (!seenValues.has(dedupeKey)) {
          seenValues.add(dedupeKey);
          entries.push([source, val]);
        }
      }
    }
  }
  return entries;
}

export function scanText(text, { dirs } = {}) {
  const content = String(text || '');
  const findings = [];
  const seenLabels = new Set();

  if (content) {
    for (const [ruleName, re] of REGEX_RULES) {
      if (re.test(content)) {
        const key = `regex:${ruleName}`;
        if (!seenLabels.has(key)) {
          seenLabels.add(key);
          findings.push({ kind: 'regex', rule: ruleName });
        }
      }
    }
    for (const [source, secretVal] of loadLocalSecrets(dirs)) {
      if (content.includes(secretVal)) {
        const key = `local_secret:${source}`;
        if (!seenLabels.has(key)) {
          seenLabels.add(key);
          findings.push({ kind: 'local_secret', source });
        }
      }
    }
  }

  return {
    ok: findings.length === 0,
    blocked: findings.length > 0,
    findings,
  };
}

export function formatFindings(findings) {
  return (findings || [])
    .map((f) => (f?.kind === 'regex' ? `rule:${f.rule || 'unknown'}` : String(f?.source || 'local_secret')))
    .join(', ');
}

function main() {
  const args = process.argv.slice(2);
  let useStdin = false;
  let filePath = '';
  let dirsArg = null;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--stdin') useStdin = true;
    else if (a === '--json') asJson = true;
    else if (a === '--file') filePath = args[++i] || '';
    else if (a.startsWith('--file=')) filePath = a.slice('--file='.length);
    else if (a === '--dirs') dirsArg = args[++i] ?? '';
    else if (a.startsWith('--dirs=')) dirsArg = a.slice('--dirs='.length);
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }

  if (useStdin === Boolean(filePath)) {
    console.error('Usage: node scripts/secret-guard.mjs (--stdin | --file <path>) [--dirs <d1:d2>] [--json]');
    process.exit(2);
  }

  let content = '';
  if (useStdin) {
    content = readFileSync(0, 'utf8');
  } else {
    const abs = resolve(expandHome(filePath));
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      console.error(`secret-guard: file not found: ${abs}`);
      process.exit(2);
    }
    content = readFileSync(abs, 'utf8');
  }

  const dirs = dirsArg === null ? undefined : dirsArg.split(delimiter).map((s) => s.trim()).filter(Boolean).map(expandHome);
  const res = scanText(content, { dirs });

  if (asJson) {
    console.log(JSON.stringify(res));
  } else if (res.blocked) {
    console.error(`SECRET_BLOCKED (no value echoed): ${formatFindings(res.findings)}`);
  } else {
    console.log('OK');
  }
  process.exit(res.blocked ? BLOCK_EXIT_CODE : 0);
}

if (isMainModule(import.meta.url)) main();
