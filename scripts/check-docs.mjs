#!/usr/bin/env node
// 基础文档与脚本校验：CLAUDE.md < 8KB、AGENTS/GEMINI 指向 CLAUDE.md、本地链接存在、scripts/*.mjs 语法通过。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_CLAUDE_BYTES = 8192;
const MAX_POINTER_LINES = 6;
const errors = [];

// 1. CLAUDE.md 体积检查
const claudePath = join(ROOT, 'CLAUDE.md');
if (!existsSync(claudePath)) {
  errors.push('缺失 CLAUDE.md');
} else {
  const size = statSync(claudePath).size;
  if (size >= MAX_CLAUDE_BYTES) {
    errors.push(`CLAUDE.md 超出 8KB 上限：${size} bytes >= ${MAX_CLAUDE_BYTES}`);
  }
}

// 2. AGENTS.md / GEMINI.md 指针检查
for (const name of ['AGENTS.md', 'GEMINI.md']) {
  const p = join(ROOT, name);
  if (!existsSync(p)) {
    errors.push(`缺失 ${name}`);
    continue;
  }
  const text = readFileSync(p, 'utf8');
  const lines = text.trim().split(/\r?\n/).length;
  if (!text.includes('CLAUDE.md')) {
    errors.push(`${name} 未指向 CLAUDE.md`);
  }
  if (lines > MAX_POINTER_LINES) {
    errors.push(`${name} 过长（${lines} 行 > ${MAX_POINTER_LINES} 行），应保持精简指针`);
  }
}

// 3. 本地 markdown 链接存在性检查
const docsDir = join(ROOT, 'docs');
const extraDocs = existsSync(docsDir)
  ? readdirSync(docsDir).filter((f) => f.endsWith('.md')).sort().map((f) => `docs/${f}`)
  : [];
const docFiles = ['CLAUDE.md', 'AGENTS.md', 'AGENTS.en.md', 'GEMINI.md', 'README.md', 'README.en.md', ...extraDocs];
const linkRe = /\[[^\]]*\]\(([^)]+)\)/g;
for (const rel of docFiles) {
  const full = join(ROOT, rel);
  if (!existsSync(full)) continue;
  const text = readFileSync(full, 'utf8');
  const baseDir = dirname(full);
  for (const m of text.matchAll(linkRe)) {
    const rawTarget = m[1].trim().split('#')[0];
    if (!rawTarget || /^(https?:|mailto:|sidecar:)/.test(rawTarget)) continue;
    const resolved = resolve(baseDir, rawTarget);
    if (!existsSync(resolved)) {
      errors.push(`${rel} 存在断链：${rawTarget}`);
    }
  }
}

// 4. scripts/*.mjs 语法检查（node --check）
const scriptsDir = join(ROOT, 'scripts');
const scriptFiles = readdirSync(scriptsDir).filter((f) => f.endsWith('.mjs')).sort();
for (const f of scriptFiles) {
  const r = spawnSync(process.execPath, ['--check', join(scriptsDir, f)], { encoding: 'utf8' });
  if (r.status !== 0) {
    errors.push(`scripts/${f} 语法检查失败：${(r.stderr || r.stdout).trim()}`);
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error('FAIL:', e);
  process.exit(1);
}

const claudeSize = statSync(claudePath).size;
console.log(
  `OK: CLAUDE.md=${claudeSize}B (<8KB), AGENTS/GEMINI pointers valid, ${docFiles.length} doc link checks passed, ${scriptFiles.length} scripts passed node --check`
);
