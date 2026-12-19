#!/usr/bin/env node
// task-link-cascade.mjs — Linked T/P auto-discovery & batch date-cascade planner/applier.
// Usage:
//   node scripts/task-link-cascade.mjs graph --root <workspace> [--json]
//   node scripts/task-link-cascade.mjs plan  --root <workspace> --code <Txx|Pxx> --shift-days <+N|-N> [--max-depth 2] [--json]
//   node scripts/task-link-cascade.mjs apply --root <workspace> --code <Txx|Pxx> --shift-days <+N|-N> [--max-depth 2]
//                                            [--dry-run] [--include-text-refs] [--commit] [--commit-prefix "[bookkeeping]"] [--json]
// Zero external dependencies (Node built-ins + git).

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib.mjs';

const CODE_REF_RE = /\b[PT]\d{2,4}\b/g;
const CLOSED_STATUS_RE = /^(done|cancelled|canceled|archived)$/i;
const VALID_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const expandHome = (p) => String(p || '').replace(/^~(?=$|[\\/])/, homedir());

export function isValidDay(v) {
  const s = String(v || '').trim();
  if (!VALID_DAY_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDays(dayStr, delta) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function stripInlineComment(raw) {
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

export function splitFrontAndBody(text) {
  const m = String(text || '').match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))([\s\S]*)$/);
  if (!m) {
    return { hasFront: false, prefix: '', frontRaw: '', suffix: '', body: String(text || ''), fm: {} };
  }
  const fm = {};
  for (const line of m[2].split(/\r?\n/)) {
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
  return { hasFront: true, prefix: m[1], frontRaw: m[2], suffix: m[3], body: m[4], fm };
}

function stripBodyNoise(body) {
  return String(body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ');
}

function extractCodes(str) {
  return [...new Set(String(str || '').match(CODE_REF_RE) || [])];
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

function cleanDay(v) {
  const s = String(v || '').trim();
  return isValidDay(s) ? s : null;
}

export function buildGraph(root) {
  const repoRoot = resolve(expandHome(root));
  const projectsDir = join(repoRoot, 'projects');
  const cards = new Map();

  for (const projDirName of lsDirs(projectsDir)) {
    if (projDirName.toLowerCase() === 'archive') continue;
    const projPath = join(projectsDir, projDirName);
    const projProgress = join(projPath, 'progress.md');
    if (!existsSync(projProgress)) continue;

    const pText = readFileSync(projProgress, 'utf8');
    const pParsed = splitFrontAndBody(pText);
    const pCode = (pParsed.fm.code || projDirName.match(/^(P\d{2,4})\b/)?.[1] || '').toUpperCase();
    const pStatus = pParsed.fm.status || 'active';
    if (pCode && !CLOSED_STATUS_RE.test(pStatus)) {
      cards.set(pCode, {
        code: pCode,
        kind: 'project',
        dir: projDirName,
        status: pStatus,
        file: projProgress,
        rel_path: relative(repoRoot, projProgress),
        date_field: 'milestone_due',
        date_value: cleanDay(pParsed.fm.milestone_due),
        due: cleanDay(pParsed.fm.due),
        next_at: cleanDay(pParsed.fm.next_at),
        milestone_due: cleanDay(pParsed.fm.milestone_due),
        explicit_refs: extractCodes(`${pParsed.fm.relates || ''} ${pParsed.fm.depends_on || ''}`),
        text_refs: extractCodes(stripBodyNoise(pParsed.body)),
      });
    }

    const tasksDir = join(projPath, 'tasks');
    for (const taskDirName of lsDirs(tasksDir)) {
      if (taskDirName.toLowerCase() === 'archive') continue;
      const tProgress = join(tasksDir, taskDirName, 'progress.md');
      if (!existsSync(tProgress)) continue;

      const tText = readFileSync(tProgress, 'utf8');
      const tParsed = splitFrontAndBody(tText);
      const tCode = (tParsed.fm.code || taskDirName.match(/^(T\d{2,4})\b/)?.[1] || '').toUpperCase();
      const tStatus = tParsed.fm.status || 'in-progress';
      if (!tCode || CLOSED_STATUS_RE.test(tStatus)) continue;

      cards.set(tCode, {
        code: tCode,
        kind: 'task',
        project: pCode || projDirName,
        dir: taskDirName,
        status: tStatus,
        file: tProgress,
        rel_path: relative(repoRoot, tProgress),
        date_field: 'next_at',
        date_value: cleanDay(tParsed.fm.next_at),
        due: cleanDay(tParsed.fm.due),
        next_at: cleanDay(tParsed.fm.next_at),
        milestone_due: null,
        explicit_refs: extractCodes(`${tParsed.fm.relates || ''} ${tParsed.fm.depends_on || ''}`),
        text_refs: extractCodes(stripBodyNoise(tParsed.body)),
      });
    }
  }

  // Build deduplicated undirected/directed adjacency excluding self-refs and missing/archived cards
  const edges = [];
  const edgeKeys = new Set();
  const adj = new Map();
  for (const code of cards.keys()) adj.set(code, []);

  function addEdge(from, to, source) {
    if (!from || !to || from === to) return;
    if (!cards.has(from) || !cards.has(to)) return;
    const key = `${from}->${to}:${source}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from, to, source });
    adj.get(from).push({ to, source });
  }

  for (const card of cards.values()) {
    for (const ref of card.explicit_refs) {
      addEdge(card.code, ref, 'explicit');
    }
    for (const ref of card.text_refs) {
      if (!card.explicit_refs.includes(ref)) {
        addEdge(card.code, ref, 'text');
      }
    }
  }

  return {
    root: repoRoot,
    nodes: [...cards.values()].sort((a, b) => a.code.localeCompare(b.code)),
    edges,
    cards,
    adj,
  };
}

export function planCascade({ root, code, shiftDays, maxDepth = 2 }) {
  const startCode = String(code || '').toUpperCase();
  const delta = Number(shiftDays);
  if (!startCode) throw new Error('Missing --code <Txx|Pxx>');
  if (!Number.isInteger(delta) || delta === 0) throw new Error('--shift-days must be a non-zero integer');

  const graph = buildGraph(root);
  if (!graph.cards.has(startCode)) {
    throw new Error(`Active card not found: ${startCode}`);
  }

  const visited = new Map(); // code -> { depth, source }
  visited.set(startCode, { depth: 0, source: 'root' });
  const queue = [{ code: startCode, depth: 0, source: 'root' }];

  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur.depth >= maxDepth) continue;
    for (const edge of graph.adj.get(cur.code) || []) {
      const nextSource = cur.source === 'text' || edge.source === 'text' ? 'text' : 'explicit';
      if (visited.has(edge.to)) {
        // Upgrade text path to explicit if discovered later at same/allowed depth
        const prev = visited.get(edge.to);
        if (prev.source === 'text' && nextSource === 'explicit') {
          prev.source = 'explicit';
        }
        continue;
      }
      visited.set(edge.to, { depth: cur.depth + 1, source: nextSource });
      queue.push({ code: edge.to, depth: cur.depth + 1, source: nextSource });
    }
  }

  const auto_updates = [];
  const hard_due_conflicts = [];
  const manual_review = [];

  for (const [nodeCode, meta] of visited.entries()) {
    if (nodeCode === startCode) continue;
    const card = graph.cards.get(nodeCode);
    const field = card.kind === 'project' ? 'milestone_due' : 'next_at';
    const currentDate = card.kind === 'project' ? card.milestone_due : card.next_at;

    const item = {
      code: card.code,
      kind: card.kind,
      depth: meta.depth,
      link_source: meta.source,
      file: card.file,
      rel_path: card.rel_path,
      field,
      old_date: currentDate,
      new_date: currentDate ? addDays(currentDate, delta) : null,
      hard_due: card.due,
    };

    if (meta.source === 'text') {
      if (card.kind === 'task' && card.due && item.new_date && item.new_date > card.due) {
        hard_due_conflicts.push({ ...item, reason: `Shifted ${field} (${item.new_date}) exceeds hard due (${card.due})` });
      } else {
        manual_review.push({ ...item, reason: currentDate ? 'Discovered via body text reference only' : 'Text reference with no date field' });
      }
      continue;
    }

    if (!currentDate) {
      manual_review.push({ ...item, reason: `Explicit link but missing ${field}` });
      continue;
    }

    // Never auto-overwrite or push past a formal hard due on a T card.
    if (card.kind === 'task' && card.due && item.new_date > card.due) {
      hard_due_conflicts.push({ ...item, reason: `Shifted next_at (${item.new_date}) exceeds hard due (${card.due})` });
      continue;
    }

    auto_updates.push(item);
  }

  return {
    root: graph.root,
    origin: startCode,
    shift_days: delta,
    max_depth: maxDepth,
    auto_updates,
    hard_due_conflicts,
    manual_review,
  };
}

function updateFrontmatterDate(filePath, field, newDate) {
  if (field === 'due') {
    throw new Error('Safety guard: refusing to auto-modify formal hard due field');
  }
  const text = readFileSync(filePath, 'utf8');
  const parsed = splitFrontAndBody(text);
  if (!parsed.hasFront) return false;
  const re = new RegExp(`^(${field}:\\s*)(.*)$`, 'm');
  let nextFront;
  if (re.test(parsed.frontRaw)) {
    nextFront = parsed.frontRaw.replace(re, `$1${newDate}`);
  } else {
    nextFront = `${parsed.frontRaw}\n${field}: ${newDate}`;
  }
  writeFileSync(filePath, `${parsed.prefix}${nextFront}${parsed.suffix}${parsed.body}`, 'utf8');
  return true;
}

export function applyCascade({
  root,
  code,
  shiftDays,
  maxDepth = 2,
  dryRun = false,
  includeTextRefs = false,
  commit = false,
  commitPrefix = '[bookkeeping]',
}) {
  const plan = planCascade({ root, code, shiftDays, maxDepth });
  const targets = [...plan.auto_updates];
  if (includeTextRefs) {
    for (const m of plan.manual_review) {
      if (m.old_date && m.new_date && !(m.kind === 'task' && m.hard_due && m.new_date > m.hard_due)) {
        targets.push(m);
      }
    }
  }

  const applied = [];
  const skipped = [];

  for (const t of targets) {
    if (dryRun) {
      applied.push({ ...t, dry_run: true });
      continue;
    }
    const ok = updateFrontmatterDate(t.file, t.field, t.new_date);
    if (ok) applied.push({ ...t, dry_run: false });
    else skipped.push({ ...t, reason: 'No YAML frontmatter found' });
  }

  let committed = false;
  let commitSha = null;
  if (commit && !dryRun && applied.length > 0) {
    const relFiles = [...new Set(applied.map((a) => a.rel_path))];
    execFileSync('git', ['-C', plan.root, 'add', '--', ...relFiles], { timeout: 10000 });
    const msg = `${commitPrefix} cascade ${plan.origin} ${plan.shift_days > 0 ? '+' : ''}${plan.shift_days}d (${applied.map((a) => a.code).join(', ')})`;
    execFileSync('git', ['-C', plan.root, 'commit', '-m', msg], { timeout: 10000 });
    commitSha = execFileSync('git', ['-C', plan.root, 'rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      timeout: 5000,
    }).trim();
    committed = true;
  }

  return {
    ...plan,
    dry_run: dryRun,
    include_text_refs: includeTextRefs,
    applied,
    skipped,
    committed,
    commit_sha: commitSha,
  };
}

function parseArgs(argv) {
  const cmd = argv[0];
  const opt = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    cmd,
    root: opt('--root'),
    code: opt('--code'),
    shiftDays: opt('--shift-days'),
    maxDepth: opt('--max-depth') ? Number(opt('--max-depth')) : 2,
    commitPrefix: opt('--commit-prefix') || '[bookkeeping]',
    json: argv.includes('--json'),
    dryRun: argv.includes('--dry-run'),
    includeTextRefs: argv.includes('--include-text-refs'),
    commit: argv.includes('--commit'),
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadConfig({ required: false }) || {};
  const root = opts.root || cfg.workRoot;
  if (!opts.cmd || !root) {
    console.error('Usage: node scripts/task-link-cascade.mjs <graph|plan|apply> --root <workspace> [options]');
    process.exit(2);
  }

  if (opts.cmd === 'graph') {
    const g = buildGraph(root);
    const out = { root: g.root, nodes: g.nodes, edges: g.edges };
    if (opts.json) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    console.log(`graph: ${g.nodes.length} active node(s), ${g.edges.length} edge(s)`);
    for (const e of g.edges) console.log(`  ${e.from} -> ${e.to} [${e.source}]`);
    return;
  }

  if (opts.cmd === 'plan') {
    const plan = planCascade({ root, code: opts.code, shiftDays: opts.shiftDays, maxDepth: opts.maxDepth });
    if (opts.json) {
      console.log(JSON.stringify(plan, null, 2));
      return;
    }
    console.log(`plan: ${plan.origin} shift ${plan.shift_days > 0 ? '+' : ''}${plan.shift_days}d (maxDepth=${plan.max_depth})`);
    console.log(`  auto_updates (${plan.auto_updates.length}):`);
    for (const u of plan.auto_updates) console.log(`    ${u.code} ${u.field}: ${u.old_date} -> ${u.new_date}`);
    console.log(`  hard_due_conflicts (${plan.hard_due_conflicts.length}):`);
    for (const c of plan.hard_due_conflicts) console.log(`    ${c.code} ${c.reason}`);
    console.log(`  manual_review (${plan.manual_review.length}):`);
    for (const m of plan.manual_review) console.log(`    ${m.code} ${m.reason}`);
    return;
  }

  if (opts.cmd === 'apply') {
    const res = applyCascade({
      root,
      code: opts.code,
      shiftDays: opts.shiftDays,
      maxDepth: opts.maxDepth,
      dryRun: opts.dryRun,
      includeTextRefs: opts.includeTextRefs,
      commit: opts.commit,
      commitPrefix: opts.commitPrefix,
    });
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`apply${res.dry_run ? ' (dry-run)' : ''}: ${res.applied.length} updated, ${res.hard_due_conflicts.length} hard-due conflict(s), ${res.manual_review.length} manual review`);
    if (res.committed) console.log(`  committed: ${res.commit_sha}`);
    return;
  }

  console.error(`Unknown subcommand: ${opts.cmd}`);
  process.exit(2);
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
