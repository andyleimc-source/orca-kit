#!/usr/bin/env node
// duty-ledger：项目级定时与资源账本门卫（零依赖，兼容 Mac / Windows / Linux）。
// 真相源：各项目 plan.md（或主文档）的 `## 值班说明` / `## Duty` 下 `### 定时与资源账本` / `### Duty & Resource Ledger` 表格。
// 子命令：
//   check <P编号或目录> [--root <仓>] [--job <id>] [--today YYYY-MM-DD]
//   impact <目标> [--root <仓>] [--today YYYY-MM-DD] [--json]
//   audit [--root <仓>] [--today YYYY-MM-DD] [--json]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { gateLog, isMainModule, langOf, listAutomations, loadConfig, today } from './lib.mjs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_MAP = {
  active: 'active',
  开启: 'active',
  启用: 'active',
  on: 'active',
  paused: 'paused',
  暂停: 'paused',
  已暂停: 'paused',
  off: 'paused',
  retired: 'retired',
  废止: 'retired',
  停用: 'retired',
  已停用: 'retired',
};
const ROLE_MAP = {
  上游: 'upstream',
  下游: 'downstream',
  独立: 'independent',
  upstream: 'upstream',
  downstream: 'downstream',
  independent: 'independent',
};

function expandHome(p) {
  return String(p || '').replace(/^~(?=$|[\\/])/, homedir());
}

function stripCell(s) {
  let out = String(s || '').trim();
  while (out.length >= 2 && out.startsWith('`') && out.endsWith('`')) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

function isEmptyCell(s) {
  return ['', '-', '—', '无', 'none', 'n/a'].includes(String(s || '').trim().toLowerCase());
}

export function isDutySectionPaused(planText) {
  return /^#{2,3}\s*(?:值班说明|Duty(?:\s+Schedule|\s+Spec)?).*(?:已暂停|paused)/im.test(String(planText || ''));
}

export function parseLedgerRows(planText) {
  const text = String(planText || '');
  const lines = text.split(/\r?\n/);
  let secStart = -1;
  let secEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s*(?:值班说明|Duty(?:\s+Schedule|\s+Spec)?)(?:\s|[（(]|$)/i.test(lines[i])) {
      secStart = i + 1;
      for (let j = secStart; j < lines.length; j++) {
        if (/^##\s/.test(lines[j])) {
          secEnd = j;
          break;
        }
      }
      break;
    }
  }
  if (secStart < 0) return [];

  let ledStart = -1;
  let ledEnd = secEnd;
  for (let i = secStart; i < secEnd; i++) {
    if (/^###\s*(?:定时与资源账本|Duty\s*(?:&|and)\s*Resource\s+Ledger)(?:\s|[（(]|$)/i.test(lines[i])) {
      ledStart = i + 1;
      for (let j = ledStart; j < secEnd; j++) {
        if (/^###\s/.test(lines[j])) {
          ledEnd = j;
          break;
        }
      }
      break;
    }
  }
  if (ledStart < 0) return [];

  const rows = [];
  let headerSeen = false;
  for (let i = ledStart; i < ledEnd; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('|')) {
      if (headerSeen && rows.length) break;
      continue;
    }
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(stripCell);
    if (!cells.length) continue;
    const nonEmpty = cells.filter((c) => c !== '');
    if (nonEmpty.length && nonEmpty.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s+/g, '')))) {
      continue;
    }
    if (!headerSeen && cells[0].toLowerCase() === 'id') {
      headerSeen = true;
      continue;
    }
    headerSeen = true;
    if (cells.length < 6) continue;
    const padded = [...cells];
    while (padded.length < 8) padded.push('-');
    const [id, lineRaw, roleRaw, depRaw, name, statusRaw, expRaw, resRaw] = padded;
    if (!id || isEmptyCell(id)) continue;
    const statusKey = statusRaw.trim().toLowerCase();
    const roleKey = roleRaw.trim().toLowerCase();
    rows.push({
      id,
      line: isEmptyCell(lineRaw) ? '' : lineRaw,
      role: ROLE_MAP[roleKey] || ROLE_MAP[roleRaw.trim()] || roleRaw.trim(),
      dep: isEmptyCell(depRaw) ? '' : depRaw,
      name,
      status: STATUS_MAP[statusKey] || STATUS_MAP[statusRaw.trim()] || statusKey,
      status_raw: statusRaw,
      expires: isEmptyCell(expRaw) ? '' : expRaw,
      resources: isEmptyCell(resRaw) ? '' : resRaw,
    });
  }
  return rows;
}

function isExpired(row, todayStr) {
  return Boolean(row.expires && DATE_RE.test(row.expires) && todayStr > row.expires);
}

export function evalLedgerRow(row, allRows, todayStr, visiting = new Set()) {
  const jid = row.id;
  if (visiting.has(jid)) {
    return { ok: false, code: 'ORPHAN_UPSTREAM', reason: `dependency cycle (${jid})` };
  }
  const nextVisiting = new Set(visiting);
  nextVisiting.add(jid);

  if (row.status !== 'active') {
    return { ok: false, code: `STATUS_${String(row.status || 'UNKNOWN').toUpperCase()}`, reason: `status=${row.status || 'unknown'}` };
  }
  if (isExpired(row, todayStr)) {
    return { ok: false, code: 'EXPIRED', reason: `expired(${row.expires})` };
  }

  const depExpr = String(row.dep || '').trim();
  if (!depExpr) return { ok: true, code: 'OK', reason: 'ok' };

  const byId = new Map((allRows || []).map((r) => [r.id, r]));
  const tokens = depExpr.split(/[,，]+/).map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) return { ok: true, code: 'OK', reason: 'ok' };

  const lineTokens = tokens.filter((t) => /:(?:下游|downstream)$/i.test(t));
  const idTokens = tokens.filter((t) => !lineTokens.includes(t));

  for (const lt of lineTokens) {
    const targetLine = lt.slice(0, lt.lastIndexOf(':')).trim();
    const downs = (allRows || []).filter(
      (r) => r.line === targetLine && r.role === 'downstream' && r.id !== jid
    );
    if (downs.some((r) => r.status === 'active' && !isExpired(r, todayStr))) {
      return { ok: true, code: 'OK', reason: 'ok' };
    }
  }

  for (const idTok of idTokens) {
    const target = byId.get(idTok);
    if (!target) continue;
    const ev = evalLedgerRow(target, allRows, todayStr, nextVisiting);
    if (ev.ok) return { ok: true, code: 'OK', reason: 'ok' };
  }

  if (lineTokens.length && !idTokens.length) {
    const tline = lineTokens[0].slice(0, lineTokens[0].lastIndexOf(':')).trim();
    return {
      ok: false,
      code: 'ORPHAN_UPSTREAM',
      reason: `orphan upstream (sub-line "${tline}" has no active downstream)`,
    };
  }
  return { ok: false, code: 'ORPHAN_UPSTREAM', reason: `dependency ${depExpr} is inactive` };
}

function readFrontmatterStatus(progressPath) {
  if (!existsSync(progressPath)) return '';
  const txt = readFileSync(progressPath, 'utf8');
  const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return '';
  const sm = m[1].match(/^status:\s*(.+)$/m);
  return sm ? sm[1].trim().replace(/^['"]|['"]$/g, '') : '';
}

function pCodeOf(dirName) {
  return dirName.match(/^(P\d+)(?:-|$)/i)?.[1]?.toUpperCase() || dirName;
}

function resolveProjectDir(root, arg) {
  if (existsSync(arg) && existsSync(join(arg, 'progress.md'))) return resolve(arg);
  const projectsDir = join(root, 'projects');
  if (!existsSync(projectsDir)) return null;
  const dirs = readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const exact = dirs.find((d) => d === arg || pCodeOf(d) === String(arg).toUpperCase());
  if (exact) return join(projectsDir, exact);
  const partial = dirs.find((d) => d.startsWith(`${arg}-`) || d.includes(arg));
  return partial ? join(projectsDir, partial) : null;
}

export function scanProjectLedgers(root) {
  const repoRoot = resolve(expandHome(root));
  const projectsDir = join(repoRoot, 'projects');
  if (!existsSync(projectsDir)) return [];
  const out = [];
  for (const d of readdirSync(projectsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!d.isDirectory() || d.name.toLowerCase() === 'archive') continue;
    const pdir = join(projectsDir, d.name);
    const planPath = join(pdir, 'plan.md');
    const progPath = join(pdir, 'progress.md');
    if (!existsSync(planPath)) continue;
    const planText = readFileSync(planPath, 'utf8');
    const rows = parseLedgerRows(planText);
    const hasDuty = /^##\s*(?:值班说明|Duty(?:\s+Schedule|\s+Spec)?)(?:\s|[（(]|$)/im.test(planText);
    if (!rows.length && !hasDuty) continue;
    out.push({
      code: pCodeOf(d.name),
      dir: d.name,
      path: pdir,
      status: readFrontmatterStatus(progPath) || 'active',
      dutyPaused: isDutySectionPaused(planText),
      rows,
    });
  }
  return out;
}

function safeListAutomations() {
  try {
    return { automations: listAutomations(), reachable: true };
  } catch {
    return { automations: [], reachable: false };
  }
}

export function findImpact({ root, target, todayStr, automations = [] }) {
  const q = String(target || '').trim().toLowerCase();
  const projects = scanProjectLedgers(root);
  const matchedRows = [];
  for (const p of projects) {
    const projHit = p.code.toLowerCase() === q || p.dir.toLowerCase().includes(q);
    for (const r of p.rows) {
      const hay = [r.id, r.line, r.name, r.dep, r.resources].join(' ').toLowerCase();
      if (projHit || (q && hay.includes(q))) {
        const ev = evalLedgerRow(r, p.rows, todayStr);
        matchedRows.push({
          project: p.code,
          projectStatus: p.status,
          ...r,
          eval: ev,
        });
      }
    }
  }
  const ledgerNames = new Set(matchedRows.map((r) => r.name));
  const matchedAutomations = (automations || [])
    .filter((a) => {
      const name = String(a.name || '');
      const prompt = String(a.prompt || '');
      return ledgerNames.has(name) || (q && (name.toLowerCase().includes(q) || prompt.toLowerCase().includes(q)));
    })
    .map((a) => ({ id: a.id, name: a.name, enabled: a.enabled !== false, rrule: a.rrule || null }));
  return { target, today: todayStr, rows: matchedRows, automations: matchedAutomations };
}

export function auditLedgers({ root, todayStr, automations = [] }) {
  const projects = scanProjectLedgers(root);
  const findings = [];
  const declaredActiveNames = new Set();
  const declaredAllNames = new Set();
  const autoByName = new Map((automations || []).map((a) => [a.name, a]));

  for (const p of projects) {
    const projInactive = p.status !== 'active' || p.dutyPaused;
    for (const r of p.rows) {
      if (r.name) declaredAllNames.add(r.name);
      if (r.status === 'active' && !projInactive) {
        if (r.name) declaredActiveNames.add(r.name);
        if (isExpired(r, todayStr)) {
          findings.push({
            kind: 'expired_active',
            project: p.code,
            id: r.id,
            name: r.name,
            detail: `active in ledger but expired on ${r.expires}`,
          });
        } else {
          const ev = evalLedgerRow(r, p.rows, todayStr);
          if (!ev.ok && ev.code === 'ORPHAN_UPSTREAM') {
            findings.push({
              kind: 'orphan_upstream',
              project: p.code,
              id: r.id,
              name: r.name,
              detail: ev.reason,
            });
          }
        }
      }
      if (autoByName.size && r.name && autoByName.has(r.name)) {
        const a = autoByName.get(r.name);
        const enabled = a.enabled !== false;
        const shouldEnable = r.status === 'active' && !projInactive && evalLedgerRow(r, p.rows, todayStr).ok;
        if (enabled !== shouldEnable) {
          findings.push({
            kind: 'ledger_orca_drift',
            project: p.code,
            id: r.id,
            name: r.name,
            detail: `ledger expects enabled=${shouldEnable}, automation has enabled=${enabled}`,
          });
        }
      }
    }
  }

  for (const a of automations || []) {
    if (a.enabled === false) continue;
    const name = String(a.name || '');
    if (/^(?:值班·|Duty · )/.test(name) && !declaredAllNames.has(name)) {
      findings.push({
        kind: 'unledgered_duty',
        project: null,
        id: a.id || name,
        name,
        detail: 'enabled duty automation has no matching ledger row',
      });
    }
  }

  return {
    today: todayStr,
    projects: projects.length,
    declared_active: declaredActiveNames.size,
    findings,
  };
}

function parseOpts(argv) {
  const opt = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    root: opt('--root'),
    job: opt('--job'),
    today: opt('--today'),
    json: argv.includes('--json'),
  };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const cfg = loadConfig({ required: false }) || {};
  const en = langOf(cfg) === 'en';
  const opts = parseOpts(args);
  const root = opts.root || cfg.workRoot;
  const todayStr = opts.today || today(cfg.timezone);
  const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--root', '--job', '--today'].includes(args[i - 1])));

  if (!root) {
    if (cmd === 'check') {
      console.log('go: missing --root, pass');
      process.exit(0);
    }
    console.error(en ? 'Usage: duty-ledger.mjs check|impact|audit ... --root <workspace>' : '用法：duty-ledger.mjs check|impact|audit ... --root <工作目录>');
    process.exit(2);
  }

  if (cmd === 'check') {
    const target = positional[0];
    if (!target) {
      console.error(en ? 'Usage: duty-ledger.mjs check <P-code|dir> [--root <workspace>] [--job <id>]' : '用法：duty-ledger.mjs check <P编号|目录> [--root <工作目录>] [--job <id>]');
      process.exit(2);
    }
    try {
      const pdir = resolveProjectDir(resolve(expandHome(root)), target);
      if (!pdir || !existsSync(join(pdir, 'progress.md'))) {
        console.log(`skip: ${target} not found in projects/`);
        process.exit(1);
      }
      const st = readFrontmatterStatus(join(pdir, 'progress.md'));
      if (st && st !== 'active') {
        console.log(`skip: ${target} status=${st}`);
        process.exit(1);
      }
      const planPath = join(pdir, 'plan.md');
      const planText = existsSync(planPath) ? readFileSync(planPath, 'utf8') : '';
      if (isDutySectionPaused(planText)) {
        console.log(`skip: ${target} duty section paused`);
        process.exit(1);
      }
      const rows = parseLedgerRows(planText);
      const pcode = pCodeOf(pdir.split(/[\\/]/).pop());
      if (rows.length) {
        if (opts.job) {
          const row = rows.find((r) => r.id === opts.job);
          if (!row) {
            gateLog('duty-ledger', `${pcode}/${opts.job}`, 'skip', 'job not in ledger');
            console.log(`skip: ${pcode}/${opts.job} not in ledger`);
            process.exit(1);
          }
          const ev = evalLedgerRow(row, rows, todayStr);
          if (!ev.ok) {
            gateLog('duty-ledger', `${pcode}/${opts.job}`, 'skip', `${ev.code}: ${ev.reason}`);
            console.log(`skip: ${pcode}/${opts.job} ${ev.reason}`);
            process.exit(1);
          }
          console.log(`go: ${pcode}/${opts.job}`);
          process.exit(0);
        }
        const anyOk = rows.some((r) => evalLedgerRow(r, rows, todayStr).ok);
        if (!anyOk) {
          gateLog('duty-ledger', pcode, 'skip', 'all ledger jobs paused/expired/orphan');
          console.log(`skip: ${pcode} all ledger jobs paused/expired/orphan`);
          process.exit(1);
        }
      }
      console.log(`go: ${pcode}`);
      process.exit(0);
    } catch (err) {
      gateLog('duty-ledger', opts.job ? `${target}/${opts.job}` : target, 'go', `error: ${String(err.message).slice(0, 120)}`);
      console.log(`go: ledger check error (${String(err.message).slice(0, 80)}), pass`);
      process.exit(0);
    }
  }

  if (cmd === 'impact') {
    const target = positional[0];
    if (!target) {
      console.error(en ? 'Usage: duty-ledger.mjs impact <target> [--root <workspace>] [--json]' : '用法：duty-ledger.mjs impact <目标> [--root <工作目录>] [--json]');
      process.exit(2);
    }
    const { automations, reachable } = safeListAutomations();
    const res = findImpact({ root, target, todayStr, automations });
    res.orca_reachable = reachable;
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(en ? `Impact for "${target}" (${res.rows.length} ledger row(s), ${res.automations.length} automation(s)):` : `影响面「${target}」（账本 ${res.rows.length} 条，定时任务 ${res.automations.length} 条）：`);
    for (const r of res.rows) {
      console.log(`- [${r.project}] ${r.id} (${r.role}) ${r.name} | status=${r.status}${r.expires ? ` exp=${r.expires}` : ''}${r.eval.ok ? '' : ` | ${r.eval.code}`}`);
    }
    for (const a of res.automations) {
      console.log(`- [automation] ${a.name} | enabled=${a.enabled}`);
    }
    if (!reachable) console.log(en ? '(Note: Orca CLI unreachable; checked ledger files only)' : '（提示：未连上 Orca，仅检查了项目账本）');
    return;
  }

  if (cmd === 'audit') {
    const { automations, reachable } = safeListAutomations();
    const res = auditLedgers({ root, todayStr, automations });
    res.orca_reachable = reachable;
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (!res.findings.length) {
      console.log(en ? `duty-ledger audit: 0 issue(s) across ${res.projects} project(s).` : `账本体检：${res.projects} 个项目，0 条异常。`);
      return;
    }
    console.log(en ? `duty-ledger audit: ${res.findings.length} issue(s):` : `账本体检：发现 ${res.findings.length} 条异常：`);
    for (const f of res.findings) {
      console.log(`- [${f.kind}] ${f.project || '-'} ${f.id} (${f.name}): ${f.detail}`);
    }
    process.exit(1);
  }

  console.error('duty-ledger.mjs check <P|dir> [--job <id>] | impact <target> | audit [--root <workspace>] [--json]');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
