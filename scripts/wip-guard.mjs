#!/usr/bin/env node
// wip-guard：在制品（WIP）硬上限体检与冷静池（wip_pool: parked）工具（零依赖）。
// 子命令：
//   check [--root <仓>] [--max-active 12] [--max-high 5] [--focus P01,P02] [--today YYYY-MM-DD] [--json]
//   park <progress.md路径> [--reason <原因>] [--dry-run]
//   unpark <progress.md路径> [--dry-run]
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { diffDays, parseFrontmatter } from './due-scan.mjs';
import { DRY, isMainModule, langOf, loadConfig, today } from './lib.mjs';

function expandHome(p) {
  return String(p || '').replace(/^~(?=$|[\\/])/, homedir());
}

function lsDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort();
  } catch {
    return [];
  }
}

function splitRawFrontmatter(text) {
  const m = String(text || '').match(/^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/);
  if (!m) return null;
  return { rawFm: m[1], body: m[2] };
}

function scoreTask(t, focusSet, todayStr) {
  const inFocus = focusSet.has(t.project_code) ? 1 : 0;
  const dueSoon = t.due && diffDays(todayStr, t.due) <= 7 ? 1 : 0;
  return [inFocus, dueSoon, t.mtimeMs];
}

function cmpScore(a, b) {
  if (a[0] !== b[0]) return b[0] - a[0];
  if (a[1] !== b[1]) return b[1] - a[1];
  return b[2] - a[2];
}

export function scanWip({ root, maxActive = 12, maxHigh = 5, focusProjects = [], todayStr }) {
  const repoRoot = resolve(expandHome(root));
  const projectsDir = join(repoRoot, 'projects');
  if (!existsSync(projectsDir)) {
    return { repo_root: repoRoot, available: false, active_count: 0, parked_count: 0, high_count: 0, active_over: 0, high_over: 0, keep_high: [], demote_high: [], park_suggest: [] };
  }
  const focusSet = new Set((focusProjects || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean));
  const refDay = todayStr || new Date().toISOString().slice(0, 10);
  const active = [];
  const parked = [];

  for (const projDir of lsDirs(projectsDir)) {
    if (projDir.toLowerCase() === 'archive') continue;
    const pCode = (projDir.match(/^(P\d+)/i)?.[1] || projDir).toUpperCase();
    const tasksDir = join(projectsDir, projDir, 'tasks');
    for (const taskDir of lsDirs(tasksDir)) {
      if (taskDir.toLowerCase() === 'archive') continue;
      const fp = join(tasksDir, taskDir, 'progress.md');
      if (!existsSync(fp)) continue;
      const txt = readFileSync(fp, 'utf8');
      const fm = parseFrontmatter(txt);
      const status = String(fm.status || 'in-progress').trim().toLowerCase();
      if (status !== 'in-progress') continue;
      const imp = String(fm.importance || '').trim();
      const isHigh = /高|\bhigh\b/i.test(imp);
      const pool = String(fm.wip_pool || '').trim().toLowerCase();
      const tCode = String(fm.code || taskDir.match(/^(T\d+)/i)?.[1] || taskDir);
      const rec = {
        code: tCode,
        project_code: pCode,
        project: projDir,
        short: String(fm.short || fm.title || taskDir),
        importance: imp,
        is_high: isHigh,
        due: /^\d{4}-\d{2}-\d{2}/.test(String(fm.due || '')) ? String(fm.due).slice(0, 10) : '',
        wip_pool: pool || 'active',
        path: fp,
        mtimeMs: statSync(fp).mtimeMs,
        in_focus: focusSet.has(pCode),
      };
      if (pool === 'parked') parked.push(rec);
      else active.push(rec);
    }
  }

  active.sort((a, b) => cmpScore(scoreTask(a, focusSet, refDay), scoreTask(b, focusSet, refDay)));
  const highs = active.filter((t) => t.is_high);
  return {
    repo_root: repoRoot,
    available: true,
    max_active: maxActive,
    max_high: maxHigh,
    active_count: active.length,
    parked_count: parked.length,
    high_count: highs.length,
    active_over: Math.max(0, active.length - maxActive),
    high_over: Math.max(0, highs.length - maxHigh),
    focus_projects: [...focusSet].sort(),
    keep_high: highs.slice(0, maxHigh),
    demote_high: highs.slice(maxHigh),
    park_suggest: active.slice(maxActive),
  };
}

export function setTaskWipPool(filePath, action, reason = '', { dry = false } = {}) {
  const full = resolve(expandHome(filePath));
  if (!existsSync(full)) throw new Error(`task card not found: ${full}`);
  const text = readFileSync(full, 'utf8');
  const split = splitRawFrontmatter(text);
  if (!split) throw new Error(`missing YAML frontmatter: ${full}`);
  const lines = split.rawFm.split(/\r?\n/).filter((ln) => !/^(?:wip_pool|wip_pool_reason):\s*/.test(ln));
  if (action === 'park') {
    lines.push('wip_pool: parked');
    if (reason) {
      const safe = String(reason).replace(/[\r\n"]+/g, ' ').trim();
      if (safe) lines.push(`wip_pool_reason: "${safe}"`);
    }
  }
  const next = `---\n${lines.join('\n')}\n---${split.body}`;
  if (!dry) {
    const tmp = `${full}.${process.pid}.tmp`;
    writeFileSync(tmp, next, 'utf8');
    renameSync(tmp, full);
  }
  return { path: full, action, changed: next !== text };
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
  const wipCfg = cfg.wip || {};

  if (cmd === 'check') {
    const root = opt('--root') || cfg.workRoot;
    if (!root) {
      console.error(en ? 'Usage: wip-guard.mjs check --root <workspace>' : '用法：wip-guard.mjs check --root <工作目录>');
      process.exit(2);
    }
    const maxActive = Number(opt('--max-active') ?? wipCfg.maxActive ?? 12);
    const maxHigh = Number(opt('--max-high') ?? wipCfg.maxHigh ?? 5);
    const focusRaw = opt('--focus');
    const focusProjects = focusRaw ? focusRaw.split(/[,，\s]+/).filter(Boolean) : wipCfg.focusProjects || [];
    const todayStr = opt('--today') || today(cfg.timezone);
    const res = scanWip({ root, maxActive, maxHigh, focusProjects, todayStr });
    if (args.includes('--json')) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const healthy = !res.high_over && !res.active_over;
    console.log(
      en
        ? `WIP check (${healthy ? 'healthy' : 'over limit'}): active ${res.active_count}/${res.max_active} (parked ${res.parked_count}), high ${res.high_count}/${res.max_high}`
        : `WIP 体检（${healthy ? '健康' : '超限'}）：活跃 ${res.active_count}/${res.max_active}（冷静池 ${res.parked_count}），高重要度 ${res.high_count}/${res.max_high}`
    );
    if (res.demote_high.length) {
      console.log((en ? 'Demote high->medium: ' : '建议降为中重要度：') + res.demote_high.map((t) => `${t.code}(${t.short})`).join(', '));
    }
    if (res.park_suggest.length) {
      console.log((en ? 'Suggest parking: ' : '建议转入冷静池：') + res.park_suggest.slice(0, 15).map((t) => `${t.code}(${t.short})`).join(', '));
    }
    return;
  }

  if (cmd === 'park' || cmd === 'unpark') {
    const filePath = args.find((a) => !a.startsWith('--'));
    if (!filePath) {
      console.error(`Usage: wip-guard.mjs ${cmd} <progress.md> [--reason <text>] [--dry-run]`);
      process.exit(2);
    }
    const r = setTaskWipPool(filePath, cmd, opt('--reason') || '', { dry: DRY });
    if (DRY) console.log(`[dry-run] ${cmd} ${r.path}`);
    else console.log(en ? `Updated (${cmd}): ${r.path}` : `已更新（${cmd === 'park' ? '转入冷静池' : '拉回活跃区'}）：${r.path}`);
    return;
  }

  console.error('wip-guard.mjs check [--root <dir>] | park <progress.md> [--reason <text>] | unpark <progress.md>');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
