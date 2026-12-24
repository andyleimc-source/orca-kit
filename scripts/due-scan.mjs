#!/usr/bin/env node
// due-scan.mjs — Dual-track time discovery gate & zero-AI reminder inbox generator.
// Usage:
//   node scripts/due-scan.mjs --root <workspace> [--scope <name>] [--today YYYY-MM-DD]
//                             [--lint] [--gate] [--shadow] [--json] [--write-state] [--state-dir <dir>]
// Zero external dependencies (Node built-ins + git).
// Strictly read-only unless --write-state or --shadow is passed.

import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_DIR, loadConfig } from './lib.mjs';

export const SCHEMA_VERSION = 1;

// Skip machine bookkeeping commits when computing last real human/AI progress touch.
export const BOOKKEEPING_RE = /^\s*(?:\[(?:记账|bookkeeping)\]|\[[^\]]+\]\s*\[(?:记账|bookkeeping)\])/i;

const CLOSED_STATUS_RE = /^(done|cancelled|canceled|archived)$/i;
const PAUSED_STATUS_RE = /^(paused|archived)$/i;
const SCHEDULED_STATUS_RE = /^scheduled$/i;
const VALID_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isBookkeeping(subject) {
  return BOOKKEEPING_RE.test(String(subject || ''));
}

export function expandHome(p) {
  return String(p || '').replace(/^~(?=$|[\\/])/, homedir());
}

export function isValidDay(v) {
  const s = String(v || '').trim();
  if (!VALID_DAY_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function cleanDay(v) {
  return isValidDay(v) ? String(v).trim() : '';
}

export function cleanText(v) {
  const t = String(v ?? '').trim();
  if (!t || t === 'null' || t === '~' || t === '""' || t === "''") return '';
  return t;
}

export function isBlockedValue(v) {
  const t = cleanText(v);
  return Boolean(t) && !/^(none|no|false|null|n\/a|-|无|没有|否)$/i.test(t);
}

export function isTruthy(v) {
  const t = cleanText(v).toLowerCase();
  if (!t || t === 'false' || t === 'no' || t === '0' || t === 'none' || t === '无' || t === '否') return false;
  return true;
}

export function addDays(dayStr, delta) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export function diffDays(fromDay, toDay) {
  const [y1, m1, d1] = fromDay.split('-').map(Number);
  const [y2, m2, d2] = toDay.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400_000);
}

export function stripInlineComment(raw) {
  if (!raw) return '';
  if (raw[0] === '"' || raw[0] === "'") {
    const quote = raw[0];
    for (let i = 1; i < raw.length; i++) {
      if (quote === '"' && raw[i] === '\\') {
        i += 1;
        continue;
      }
      if (raw[i] === quote) {
        const rest = raw.slice(i + 1);
        if (!rest.trim() || /^\s+#/.test(rest)) return raw.slice(0, i + 1);
        break;
      }
    }
    return raw;
  }
  if (raw[0] === '#') return '';
  return raw.replace(/\s+#.*$/, '').trim();
}

export function parseFrontmatter(text) {
  const m = String(text || '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!k) continue;
    let v = stripInlineComment(k[2].trim());
    if (
      (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
      (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
    ) {
      v = v.slice(1, -1);
    }
    fm[k[1]] = v;
  }
  return fm;
}

function parseListField(raw) {
  const t = cleanText(raw);
  if (!t) return [];
  const inner = t.startsWith('[') && t.endsWith(']') ? t.slice(1, -1) : t;
  return inner
    .split(/[\s,;]+/)
    .map((s) => s.replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean);
}

function lsDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

function readSafe(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function isGitRepo(root) {
  try {
    const out = execFileSync('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out === 'true';
  } catch {
    return false;
  }
}

export function getLastRealTouch(repoRoot, absPath, useGit, fallbackToday) {
  if (useGit) {
    try {
      const out = execFileSync(
        'git',
        ['-C', repoRoot, 'log', '-n', '30', '--format=%cs%x09%s', '--', absPath],
        { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const line of out.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const tab = line.indexOf('\t');
        if (tab < 0) continue;
        const day = line.slice(0, tab).trim();
        const subj = line.slice(tab + 1);
        if (isBookkeeping(subj)) continue;
        if (isValidDay(day)) return { date: day, source: 'git' };
      }
    } catch {
      // fall through to mtime
    }
  }
  try {
    const mtime = statSync(absPath).mtime;
    return { date: mtime.toISOString().slice(0, 10), source: 'mtime' };
  } catch {
    return { date: fallbackToday, source: 'fallback' };
  }
}

function localToday(tz) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || undefined,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function atomicWriteJson(filePath, data) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

function appendGateLog(stateDir, source, ...fields) {
  try {
    mkdirSync(stateDir, { recursive: true });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    appendFileSync(join(stateDir, 'gates.log'), [ts, source, ...fields.map(String)].join('\t') + '\n');
  } catch {
    // non-fatal
  }
}

export function scanWorkspace({ root, scope = 'default', today }) {
  const repoRoot = resolve(expandHome(root));
  const todayStr = isValidDay(today) ? today : localToday();
  const projectsDir = join(repoRoot, 'projects');
  const useGit = isGitRepo(repoRoot);

  const projects = [];
  const tasks = [];
  const lint = [];

  for (const projDirName of lsDirs(projectsDir)) {
    if (projDirName.toLowerCase() === 'archive') continue;
    const projPath = join(projectsDir, projDirName);
    const projProgress = join(projPath, 'progress.md');
    if (!existsSync(projProgress)) continue;

    const pFm = parseFrontmatter(readSafe(projProgress));
    const pCode = cleanText(pFm.code) || projDirName.match(/^(P\d{2,4})\b/)?.[1] || projDirName;
    const pStatus = cleanText(pFm.status) || 'active';
    const pPaused = PAUSED_STATUS_RE.test(pStatus);
    const pTouch = getLastRealTouch(repoRoot, projProgress, useGit, todayStr);

    const rawMilestoneDue = cleanText(pFm.milestone_due);
    const milestoneDue = cleanDay(rawMilestoneDue);
    if (rawMilestoneDue && !milestoneDue) {
      lint.push({ level: 'error', code: pCode, field: 'milestone_due', value: rawMilestoneDue, message: `Invalid milestone_due date: ${rawMilestoneDue}` });
    }
    const rawPNextAt = cleanText(pFm.next_at);
    const pNextAt = cleanDay(rawPNextAt);
    if (rawPNextAt && !pNextAt) {
      lint.push({ level: 'error', code: pCode, field: 'next_at', value: rawPNextAt, message: `Invalid next_at date: ${rawPNextAt}` });
    }
    const rawPDue = cleanText(pFm.due);
    const pDue = cleanDay(rawPDue);
    if (rawPDue && !pDue) {
      lint.push({ level: 'error', code: pCode, field: 'due', value: rawPDue, message: `Invalid due date: ${rawPDue}` });
    }

    const pRecord = {
      code: pCode,
      dir: projDirName,
      short: cleanText(pFm.short) || projDirName,
      status: pStatus,
      paused: pPaused,
      milestone_due: milestoneDue || null,
      review_cadence: cleanText(pFm.review_cadence) || null,
      next_at: pNextAt || null,
      due: pDue || null,
      blocked: isBlockedValue(pFm.blocked),
      importance: cleanText(pFm.importance) || null,
      last_real_touch: pTouch.date,
      touch_source: pTouch.source,
      file: projProgress,
      active_t_count: 0,
      parked_count: 0,
      blocked_count: 0,
      scheduled_count: 0,
      overdue_count: 0,
      earliest_due: null,
      big_limited: false,
      milestone_conflict_tasks: [],
    };
    projects.push(pRecord);

    const tasksDir = join(projPath, 'tasks');
    const childTasks = [];

    for (const taskDirName of lsDirs(tasksDir)) {
      if (taskDirName.toLowerCase() === 'archive') continue;
      const tProgress = join(tasksDir, taskDirName, 'progress.md');
      if (!existsSync(tProgress)) continue;

      const tFm = parseFrontmatter(readSafe(tProgress));
      const tCode = cleanText(tFm.code) || taskDirName.match(/^(T\d{2,4})\b/)?.[1] || taskDirName;
      const tStatus = cleanText(tFm.status) || 'in-progress';
      if (CLOSED_STATUS_RE.test(tStatus)) continue;

      const rawDue = cleanText(tFm.due);
      const due = cleanDay(rawDue);
      if (rawDue && !due) {
        lint.push({ level: 'error', code: tCode, field: 'due', value: rawDue, message: `Invalid due date: ${rawDue}` });
      }
      const rawNextAt = cleanText(tFm.next_at);
      const nextAt = cleanDay(rawNextAt);
      if (rawNextAt && !nextAt) {
        lint.push({ level: 'error', code: tCode, field: 'next_at', value: rawNextAt, message: `Invalid next_at date: ${rawNextAt}` });
      }

      const rawSnooze = cleanText(tFm.snooze_count);
      const snoozeCount = rawSnooze ? Number(rawSnooze) : 0;
      if (rawSnooze && (!Number.isInteger(snoozeCount) || snoozeCount < 0)) {
        lint.push({ level: 'warn', code: tCode, field: 'snooze_count', value: rawSnooze, message: `Invalid snooze_count: ${rawSnooze}` });
      }
      const safeSnooze = Number.isFinite(snoozeCount) && snoozeCount > 0 ? snoozeCount : 0;

      const touch = getLastRealTouch(repoRoot, tProgress, useGit, todayStr);
      let timeSource = 'explicit';
      let effectiveCheckAt = nextAt || null;
      if (!due && !nextAt) {
        timeSource = 'implicit_14d';
        effectiveCheckAt = addDays(touch.date, 14);
        lint.push({
          level: 'warn',
          code: tCode,
          field: 'next_at',
          value: '',
          message: `No explicit due or next_at; using implicit fallback ${effectiveCheckAt} (last_real_touch + 14d)`,
        });
      }

      const needsHuman = isTruthy(tFm.needs_human) || isTruthy(tFm.needs_owner);
      const blocked = isBlockedValue(tFm.blocked);
      const wipPool = cleanText(tFm.wip_pool).toLowerCase();
      const wipParked = wipPool === 'parked';
      const hardDueExempt = (pPaused || wipParked) && Boolean(due);
      const escalateToB = safeSnooze >= 3;

      const tDueOverdue = Boolean(due && diffDays(todayStr, due) < 0);
      const tNextOverdue = Boolean(effectiveCheckAt && diffDays(todayStr, effectiveCheckAt) < 0);
      const tScheduled =
        SCHEDULED_STATUS_RE.test(tStatus) ||
        (!blocked && !tDueOverdue && !tNextOverdue && Boolean(effectiveCheckAt && diffDays(todayStr, effectiveCheckAt) > 0));

      const tRecord = {
        code: tCode,
        project: pCode,
        dir: taskDirName,
        short: cleanText(tFm.short) || taskDirName,
        status: tStatus,
        due: due || null,
        due_hint: cleanText(tFm.due_hint) || null,
        next_at: nextAt || null,
        effective_check_at: effectiveCheckAt,
        time_source: timeSource,
        recur: cleanText(tFm.recur) || null,
        snooze_count: safeSnooze,
        escalate_to_b: escalateToB,
        needs_human: needsHuman,
        blocked,
        blocked_reason: blocked ? cleanText(tFm.blocked) : null,
        importance: cleanText(tFm.importance) || null,
        wip_pool: wipPool || 'active',
        wip_parked: wipParked,
        relates: parseListField(tFm.relates),
        depends_on: parseListField(tFm.depends_on),
        last_real_touch: touch.date,
        touch_source: touch.source,
        parent_paused: pPaused,
        hard_due_exempt: hardDueExempt,
        suppressed_by_paused_project: pPaused && !due,
        suppressed_by_wip_parked: wipParked && !due,
        milestone_conflict: Boolean(milestoneDue && due && diffDays(milestoneDue, due) > 0),
        overdue: tDueOverdue || (!due && tNextOverdue),
        due_days_left: due ? diffDays(todayStr, due) : null,
        check_days_left: effectiveCheckAt ? diffDays(todayStr, effectiveCheckAt) : null,
        file: tProgress,
      };
      tasks.push(tRecord);
      childTasks.push(tRecord);
    }

    // Real-time P <-> T aggregation (zero project-card bookkeeping commits)
    pRecord.active_t_count = childTasks.length;
    let constrainedNonScheduled = 0;
    let nonScheduledCount = 0;
    for (const t of childTasks) {
      if (t.wip_parked) {
        pRecord.parked_count++;
        if (t.due && (!pRecord.earliest_due || t.due < pRecord.earliest_due)) {
          pRecord.earliest_due = t.due;
        }
        if (t.milestone_conflict) {
          pRecord.milestone_conflict_tasks.push(t.code);
        }
        continue;
      }
      if (t.blocked) pRecord.blocked_count++;
      if (t.overdue) pRecord.overdue_count++;
      const isSched =
        SCHEDULED_STATUS_RE.test(t.status) ||
        (!t.blocked && !t.overdue && t.effective_check_at && diffDays(todayStr, t.effective_check_at) > 0);
      if (isSched) {
        pRecord.scheduled_count++;
      } else {
        nonScheduledCount++;
        if (t.blocked || t.overdue || PAUSED_STATUS_RE.test(t.status)) {
          constrainedNonScheduled++;
        }
      }
      if (t.due && (!pRecord.earliest_due || t.due < pRecord.earliest_due)) {
        pRecord.earliest_due = t.due;
      }
      if (t.milestone_conflict) {
        pRecord.milestone_conflict_tasks.push(t.code);
      }
    }
    const pIdleDays = diffDays(pRecord.last_real_touch, todayStr);
    pRecord.big_limited =
      !pPaused &&
      pIdleDays >= 7 &&
      nonScheduledCount > 0 &&
      constrainedNonScheduled / nonScheduledCount >= 0.6;
  }

  // Build 3-bucket triage: (a) autonomous, (b) human decision, (c) zero-AI reminder inbox
  const items = [];
  const remindersInbox = [];

  for (const t of tasks) {
    if (t.suppressed_by_paused_project || t.suppressed_by_wip_parked) continue;

    const reasons = [];
    let bucket = null;

    if (t.due !== null && t.due_days_left <= 0) {
      bucket = 'b';
      reasons.push(t.due_days_left === 0 ? 'hard_due_today' : 'hard_due_overdue');
    } else if (t.escalate_to_b) {
      bucket = 'b';
      reasons.push('snooze_escalated');
    } else if (t.needs_human) {
      bucket = 'b';
      reasons.push('needs_human');
    } else if (t.milestone_conflict) {
      bucket = 'b';
      reasons.push('milestone_conflict');
    } else if (t.due !== null && t.due_days_left <= 7) {
      bucket = 'c';
      reasons.push('hard_due_soon');
    } else if (t.check_days_left !== null && t.check_days_left <= 0) {
      bucket = 'c';
      reasons.push(t.time_source === 'implicit_14d' ? 'implicit_14d_due' : 'next_at_due');
    }

    if (t.hard_due_exempt && t.due !== null && t.due_days_left <= 7) {
      reasons.push('hard_due_exempt');
      if (!bucket) bucket = 'c';
    }

    if (!bucket) continue;

    const entry = {
      code: t.code,
      project: t.project,
      short: t.short,
      bucket,
      reasons,
      due: t.due,
      next_at: t.next_at,
      effective_check_at: t.effective_check_at,
      time_source: t.time_source,
      snooze_count: t.snooze_count,
      escalate_to_b: t.escalate_to_b,
      hard_due_exempt: t.hard_due_exempt,
      milestone_conflict: t.milestone_conflict,
    };
    items.push(entry);
    if (bucket === 'c') {
      remindersInbox.push({
        id: `${scope}:${t.code}:${todayStr}`,
        scope,
        code: t.code,
        project: t.project,
        short: t.short,
        reasons,
        due: t.due,
        next_at: t.next_at,
        effective_check_at: t.effective_check_at,
        time_source: t.time_source,
        created_date: todayStr,
      });
    }
  }

  const projectReviews = projects
    .filter((p) => p.big_limited || p.milestone_conflict_tasks.length > 0 || (p.milestone_due && diffDays(todayStr, p.milestone_due) <= 14))
    .map((p) => ({
      code: p.code,
      short: p.short,
      status: p.status,
      milestone_due: p.milestone_due,
      review_cadence: p.review_cadence,
      active_t_count: p.active_t_count,
      blocked_count: p.blocked_count,
      scheduled_count: p.scheduled_count,
      overdue_count: p.overdue_count,
      earliest_due: p.earliest_due,
      big_limited: p.big_limited,
      milestone_conflict_tasks: p.milestone_conflict_tasks,
      last_real_touch: p.last_real_touch,
    }));

  return {
    schema_version: SCHEMA_VERSION,
    scope,
    root: repoRoot,
    today: todayStr,
    generated_at: new Date().toISOString(),
    summary: {
      projects: projects.length,
      active_tasks: tasks.length,
      parked_tasks: tasks.filter((t) => t.wip_parked).length,
      items_total: items.length,
      bucket_a: items.filter((i) => i.bucket === 'a').length,
      bucket_b: items.filter((i) => i.bucket === 'b').length,
      bucket_c: items.filter((i) => i.bucket === 'c').length,
      project_reviews: projectReviews.length,
      lint_errors: lint.filter((l) => l.level === 'error').length,
      lint_warnings: lint.filter((l) => l.level === 'warn').length,
    },
    projects,
    tasks,
    items,
    project_reviews: projectReviews,
    reminders_inbox: remindersInbox,
    lint,
  };
}

export function writeStateFiles(stateDir, result) {
  const dir = resolve(expandHome(stateDir));
  atomicWriteJson(join(dir, `due-scan-${result.scope}.json`), {
    schema_version: SCHEMA_VERSION,
    scope: result.scope,
    today: result.today,
    generated_at: result.generated_at,
    summary: result.summary,
    items: result.items,
    lint: result.lint,
  });
  atomicWriteJson(join(dir, 'project-reviews.json'), {
    schema_version: SCHEMA_VERSION,
    scope: result.scope,
    today: result.today,
    generated_at: result.generated_at,
    reviews: result.project_reviews,
  });
  atomicWriteJson(join(dir, 'reminders-inbox.json'), {
    schema_version: SCHEMA_VERSION,
    scope: result.scope,
    today: result.today,
    generated_at: result.generated_at,
    items: result.reminders_inbox,
  });
}

function parseArgs(argv) {
  const opt = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    root: opt('--root'),
    scope: opt('--scope') || 'default',
    today: opt('--today'),
    stateDir: opt('--state-dir'),
    lint: argv.includes('--lint'),
    gate: argv.includes('--gate'),
    shadow: argv.includes('--shadow'),
    json: argv.includes('--json'),
    writeState: argv.includes('--write-state'),
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadConfig({ required: false }) || {};
  const root = opts.root || cfg.workRoot;
  const stateDir = opts.stateDir || STATE_DIR;
  const todayStr = opts.today || localToday(cfg.timezone);

  if (!root) {
    if (opts.gate) {
      console.log('go: due-scan missing --root, pass');
      process.exit(0);
    }
    console.error('Usage: node scripts/due-scan.mjs --root <workspace> [--scope <name>] [--today YYYY-MM-DD] [--lint] [--gate] [--shadow] [--json] [--write-state] [--state-dir <dir>]');
    process.exit(2);
  }

  let result;
  try {
    result = scanWorkspace({ root, scope: opts.scope, today: todayStr });
  } catch (err) {
    if (opts.gate || opts.shadow) {
      const msg = `error (${String(err?.message || err).slice(0, 80)}), pass`;
      appendGateLog(stateDir, 'due-scan', opts.scope, 'error', msg);
      console.log(`go: ${opts.scope} ${msg}`);
      process.exit(0);
    }
    console.error(`due-scan error: ${err?.message || err}`);
    process.exit(1);
  }

  if (opts.writeState) {
    writeStateFiles(stateDir, result);
  }

  const actionableCount = result.items.length + result.project_reviews.length;

  if (opts.shadow) {
    appendGateLog(
      stateDir,
      'due-scan:shadow',
      opts.scope,
      actionableCount > 0 ? 'would-go' : 'would-skip',
      `items=${result.items.length} b=${result.summary.bucket_b} c=${result.summary.bucket_c} reviews=${result.project_reviews.length}`
    );
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`shadow: ${opts.scope} items=${result.items.length} b=${result.summary.bucket_b} c=${result.summary.bucket_c} reviews=${result.project_reviews.length}`);
    process.exit(0);
  }

  if (opts.gate) {
    const go = actionableCount > 0;
    const why = `items=${result.items.length} b=${result.summary.bucket_b} c=${result.summary.bucket_c} reviews=${result.project_reviews.length}`;
    appendGateLog(stateDir, 'due-scan:gate', opts.scope, go ? 'go' : 'skip', why);
    console.log(`${go ? 'go' : 'skip'}: ${opts.scope} ${why}`);
    process.exit(go ? 0 : 1);
  }

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`due-scan [${result.scope}] @ ${result.today}`);
  console.log(`  projects: ${result.summary.projects}, active tasks: ${result.summary.active_tasks}`);
  console.log(`  items: ${result.summary.items_total} (b=${result.summary.bucket_b}, c=${result.summary.bucket_c}), project reviews: ${result.summary.project_reviews}`);
  for (const item of result.items) {
    const tag = item.bucket === 'b' ? '[B:decide]' : '[C:remind]';
    console.log(`  ${tag} ${item.code} (${item.project}) ${item.reasons.join(',')} due=${item.due || '-'} check=${item.effective_check_at || '-'}`);
  }
  for (const r of result.project_reviews) {
    console.log(`  [P:review] ${r.code} big_limited=${r.big_limited} milestone_conflicts=${r.milestone_conflict_tasks.join(',') || '-'} earliest_due=${r.earliest_due || '-'}`);
  }
  if (opts.lint) {
    console.log(`  lint: ${result.summary.lint_errors} error(s), ${result.summary.lint_warnings} warning(s)`);
    for (const l of result.lint) {
      console.log(`    [${l.level}] ${l.code} ${l.field}: ${l.message}`);
    }
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) main();
