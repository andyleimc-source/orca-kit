#!/usr/bin/env node
// wip-guard：在制品（WIP）硬上限体检、进一出一闸门（admit）、豁免保护与冷静池（wip_pool: parked）工具（零依赖）。
// 子命令：
//   check [--root <仓>] [--max-active 12] [--max-high 5] [--focus P01,P02] [--one-in-one-out] [--due-exempt-days 7] [--exempt-codes T1,T2] [--exempt-keywords k1,k2] [--today YYYY-MM-DD] [--json]
//   admit [--root <仓>] [--code Txx] [--due YYYY-MM-DD] [--title <标题>] [--max-active 12] [--one-in-one-out] [--due-exempt-days 7] [--exempt-codes T1,T2] [--exempt-keywords k1,k2] [--today YYYY-MM-DD] [--json]
//   park <progress.md路径> [--reason <原因>] [--force] [--due-exempt-days 7] [--exempt-codes T1,T2] [--exempt-keywords k1,k2] [--dry-run]
//   unpark <progress.md路径> [--dry-run]
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { diffDays, parseFrontmatter } from './due-scan.mjs';
import { DRY, isMainModule, langOf, loadConfig, today } from './lib.mjs';

const DEFAULT_DUE_EXEMPT_DAYS = 7;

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

function splitList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean);
  return String(raw).split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
}

function splitRawFrontmatter(text) {
  const m = String(text || '').match(/^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/);
  if (!m) return null;
  return { rawFm: m[1], body: m[2] };
}

export function evaluateExemption(task, policy = {}, todayStr) {
  const reasons = [];
  const codeU = String(task?.code || '').trim().toUpperCase();
  const exemptCodes = new Set(splitList(policy?.exemptCodes).map((x) => x.toUpperCase()));
  if (codeU && exemptCodes.has(codeU)) reasons.push(`whitelist:${codeU}`);

  const dueExemptDays = Number(policy?.dueExemptDays ?? DEFAULT_DUE_EXEMPT_DAYS);
  const dueStr = /^\d{4}-\d{2}-\d{2}/.test(String(task?.due || '')) ? String(task.due).slice(0, 10) : '';
  if (dueStr && todayStr) {
    if (diffDays(todayStr, dueStr) <= dueExemptDays) {
      reasons.push(`due_within_${dueExemptDays}d:${dueStr}`);
    }
  }

  const blob = `${task?.short || ''} ${task?.title || ''} ${task?.target || ''}`;
  for (const kw of splitList(policy?.exemptKeywords)) {
    if (kw && blob.includes(kw)) reasons.push(`keyword:${kw}`);
  }

  const fmEx = String(task?.wip_exempt ?? '').trim();
  if (fmEx && !/^(?:false|0|no|off)$/i.test(fmEx)) {
    reasons.push(`frontmatter:${fmEx}`);
  }
  return reasons;
}

function scoreTask(t, focusSet, todayStr, dueExemptDays = DEFAULT_DUE_EXEMPT_DAYS) {
  const exemptFlag = t.exempt ? 1 : 0;
  const inFocus = focusSet.has(t.project_code) ? 1 : 0;
  const dueSoon = t.due && diffDays(todayStr, t.due) <= dueExemptDays ? 1 : 0;
  return [exemptFlag, inFocus, dueSoon, t.mtimeMs];
}

function cmpScore(a, b) {
  if (a[0] !== b[0]) return b[0] - a[0];
  if (a[1] !== b[1]) return b[1] - a[1];
  if (a[2] !== b[2]) return b[2] - a[2];
  return b[3] - a[3];
}

export function scanWip({
  root,
  maxActive = 12,
  maxHigh = 5,
  focusProjects = [],
  oneInOneOut = false,
  dueExemptDays = DEFAULT_DUE_EXEMPT_DAYS,
  exemptCodes = [],
  exemptKeywords = [],
  todayStr,
}) {
  const repoRoot = resolve(expandHome(root));
  const projectsDir = join(repoRoot, 'projects');
  if (!existsSync(projectsDir)) {
    return {
      repo_root: repoRoot,
      available: false,
      active_count: 0,
      parked_count: 0,
      high_count: 0,
      active_over: 0,
      high_over: 0,
      exempt_count: 0,
      exempt_tasks: [],
      one_in_one_out: Boolean(oneInOneOut),
      one_in_one_out_blocked: false,
      slots_free: maxActive,
      release_needed_for_new: 0,
      release_candidates: [],
      keep_high: [],
      demote_high: [],
      park_suggest: [],
    };
  }
  const focusSet = new Set(splitList(focusProjects).map((x) => x.toUpperCase()));
  const refDay = todayStr || new Date().toISOString().slice(0, 10);
  const policy = { dueExemptDays, exemptCodes, exemptKeywords };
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
      const due = /^\d{4}-\d{2}-\d{2}/.test(String(fm.due || '')) ? String(fm.due).slice(0, 10) : '';
      const short = String(fm.short || fm.title || taskDir);
      const exemptReasons = evaluateExemption({ code: tCode, due, short, title: fm.title, target: fm.target, wip_exempt: fm.wip_exempt }, policy, refDay);
      const rec = {
        code: tCode,
        project_code: pCode,
        project: projDir,
        short,
        importance: imp,
        is_high: isHigh,
        due,
        wip_pool: pool || 'active',
        path: fp,
        mtimeMs: statSync(fp).mtimeMs,
        in_focus: focusSet.has(pCode),
        exempt: exemptReasons.length > 0,
        exempt_reasons: exemptReasons,
      };
      if (pool === 'parked') parked.push(rec);
      else active.push(rec);
    }
  }

  active.sort((a, b) => cmpScore(scoreTask(a, focusSet, refDay, dueExemptDays), scoreTask(b, focusSet, refDay, dueExemptDays)));
  const highs = active.filter((t) => t.is_high);
  const exemptTasks = active.filter((t) => t.exempt);
  const parkSuggest = active.slice(maxActive).filter((t) => !t.exempt);
  const releaseCandidates = active.filter((t) => !t.exempt).reverse().slice(0, 10);
  const blocked = Boolean(oneInOneOut && active.length >= maxActive);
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
    exempt_count: exemptTasks.length,
    exempt_tasks: exemptTasks,
    one_in_one_out: Boolean(oneInOneOut),
    one_in_one_out_blocked: blocked,
    slots_free: Math.max(0, maxActive - active.length),
    release_needed_for_new: blocked ? Math.max(1, active.length - maxActive + 1) : 0,
    release_candidates: releaseCandidates,
    keep_high: highs.slice(0, maxHigh),
    demote_high: highs.slice(maxHigh),
    park_suggest: parkSuggest,
  };
}

export function evaluateWipAdmit({
  root,
  maxActive = 12,
  maxHigh = 5,
  focusProjects = [],
  oneInOneOut = true,
  dueExemptDays = DEFAULT_DUE_EXEMPT_DAYS,
  exemptCodes = [],
  exemptKeywords = [],
  candidate = {},
  todayStr,
}) {
  const refDay = todayStr || new Date().toISOString().slice(0, 10);
  const scan = scanWip({ root, maxActive, maxHigh, focusProjects, oneInOneOut, dueExemptDays, exemptCodes, exemptKeywords, todayStr: refDay });
  const candidateReasons = evaluateExemption(candidate, { dueExemptDays, exemptCodes, exemptKeywords }, refDay);
  const blocked = Boolean(oneInOneOut && scan.active_count >= maxActive && candidateReasons.length === 0);
  return {
    allowed: !blocked,
    exitCode: blocked ? 2 : 0,
    bypass_reason: blocked ? '' : candidateReasons.length > 0 && scan.active_count >= maxActive ? 'exempt' : '',
    candidate_exempt: candidateReasons.length > 0,
    candidate_exempt_reasons: candidateReasons,
    active_count: scan.active_count,
    max_active: maxActive,
    slots_free: scan.slots_free,
    release_needed: blocked ? scan.release_needed_for_new : 0,
    release_candidates: scan.release_candidates,
    exempt_tasks: scan.exempt_tasks,
  };
}

export function setTaskWipPool(filePath, action, reason = '', { dry = false, force = false, policy = null, todayStr } = {}) {
  const full = resolve(expandHome(filePath));
  if (!existsSync(full)) throw new Error(`task card not found: ${full}`);
  const text = readFileSync(full, 'utf8');
  const split = splitRawFrontmatter(text);
  if (!split) throw new Error(`missing YAML frontmatter: ${full}`);
  if (action === 'park' && !force && policy) {
    const fm = parseFrontmatter(text);
    const refDay = todayStr || new Date().toISOString().slice(0, 10);
    const reasons = evaluateExemption(
      { code: fm.code, due: fm.due, short: fm.short, title: fm.title, target: fm.target, wip_exempt: fm.wip_exempt },
      policy,
      refDay
    );
    if (reasons.length) {
      const err = new Error(`EXEMPT_PROTECTED: ${reasons.join(', ')}`);
      err.code = 'EXEMPT_PROTECTED';
      err.exitCode = 2;
      err.reasons = reasons;
      throw err;
    }
  }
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
  const dueExemptDays = Number(opt('--due-exempt-days') ?? wipCfg.dueExemptDays ?? DEFAULT_DUE_EXEMPT_DAYS);
  const exemptCodes = opt('--exempt-codes') !== undefined ? splitList(opt('--exempt-codes')) : wipCfg.exemptCodes || [];
  const exemptKeywords = opt('--exempt-keywords') !== undefined ? splitList(opt('--exempt-keywords')) : wipCfg.exemptKeywords || [];
  const policy = { dueExemptDays, exemptCodes, exemptKeywords };
  const todayStr = opt('--today') || today(cfg.timezone);

  if (cmd === 'check') {
    const root = opt('--root') || cfg.workRoot;
    if (!root) {
      console.error(en ? 'Usage: wip-guard.mjs check --root <workspace>' : '用法：wip-guard.mjs check --root <工作目录>');
      process.exit(2);
    }
    const maxActive = Number(opt('--max-active') ?? wipCfg.maxActive ?? 12);
    const maxHigh = Number(opt('--max-high') ?? wipCfg.maxHigh ?? 5);
    const focusRaw = opt('--focus');
    const focusProjects = focusRaw ? splitList(focusRaw) : wipCfg.focusProjects || [];
    const oneInOneOut = args.includes('--one-in-one-out') || Boolean(wipCfg.oneInOneOut);
    const res = scanWip({ root, maxActive, maxHigh, focusProjects, oneInOneOut, dueExemptDays, exemptCodes, exemptKeywords, todayStr });
    if (args.includes('--json')) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const healthy = !res.high_over && !res.active_over && !res.one_in_one_out_blocked;
    console.log(
      en
        ? `WIP check (${healthy ? 'healthy' : 'over/full'}): active ${res.active_count}/${res.max_active} (parked ${res.parked_count}, exempt ${res.exempt_count}), high ${res.high_count}/${res.max_high}`
        : `WIP 体检（${healthy ? '健康' : '超限/满额'}）：活跃 ${res.active_count}/${res.max_active}（冷静池 ${res.parked_count}，豁免 ${res.exempt_count}），高重要度 ${res.high_count}/${res.max_high}`
    );
    if (res.one_in_one_out_blocked) {
      console.log(
        en
          ? `One-in-one-out blocked: release at least ${res.release_needed_for_new} non-exempt task(s) first.`
          : `进一出一拦截：新增前须先关闭或转冷静池至少 ${res.release_needed_for_new} 个非豁免任务。`
      );
    }
    if (res.demote_high.length) {
      console.log((en ? 'Demote high->medium: ' : '建议降为中重要度：') + res.demote_high.map((t) => `${t.code}(${t.short})`).join(', '));
    }
    if (res.park_suggest.length) {
      console.log((en ? 'Suggest parking: ' : '建议转入冷静池：') + res.park_suggest.slice(0, 15).map((t) => `${t.code}(${t.short})`).join(', '));
    }
    return;
  }

  if (cmd === 'admit') {
    const root = opt('--root') || cfg.workRoot;
    if (!root) {
      console.error('Usage: wip-guard.mjs admit --root <workspace> [--code Txx] [--due YYYY-MM-DD] [--title <text>] [--one-in-one-out] [--json]');
      process.exit(2);
    }
    const maxActive = Number(opt('--max-active') ?? wipCfg.maxActive ?? 12);
    const maxHigh = Number(opt('--max-high') ?? wipCfg.maxHigh ?? 5);
    const oneInOneOut = args.includes('--no-one-in-one-out') ? false : true;
    const candidate = { code: opt('--code') || '', due: opt('--due') || '', title: opt('--title') || '' };
    const res = evaluateWipAdmit({ root, maxActive, maxHigh, oneInOneOut, dueExemptDays, exemptCodes, exemptKeywords, candidate, todayStr });
    if (args.includes('--json')) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.allowed) {
      console.log(res.bypass_reason === 'exempt' ? `ADMIT (exempt: ${res.candidate_exempt_reasons.join(', ')})` : `ADMIT (${res.active_count}/${res.max_active})`);
    } else {
      const cands = res.release_candidates.slice(0, 5).map((t) => t.code).join(', ') || '(none)';
      console.error(`BLOCKED (one-in-one-out: ${res.active_count}/${res.max_active}): release >= ${res.release_needed} task(s). Candidates: ${cands}`);
    }
    process.exit(res.exitCode);
  }

  if (cmd === 'park' || cmd === 'unpark') {
    const filePath = args.find((a) => !a.startsWith('--'));
    if (!filePath) {
      console.error(`Usage: wip-guard.mjs ${cmd} <progress.md> [--reason <text>] [--force] [--dry-run]`);
      process.exit(2);
    }
    try {
      const r = setTaskWipPool(filePath, cmd, opt('--reason') || '', {
        dry: DRY,
        force: args.includes('--force'),
        policy: cmd === 'park' ? policy : null,
        todayStr,
      });
      if (DRY) console.log(`[dry-run] ${cmd} ${r.path}`);
      else console.log(en ? `Updated (${cmd}): ${r.path}` : `已更新（${cmd === 'park' ? '转入冷静池' : '拉回活跃区'}）：${r.path}`);
    } catch (e) {
      console.error(e.message);
      process.exit(e.exitCode || 1);
    }
    return;
  }

  console.error('wip-guard.mjs check | admit | park <progress.md> | unpark <progress.md>');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
