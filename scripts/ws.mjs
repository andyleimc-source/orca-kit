#!/usr/bin/env node
// 工作目录工具。规则见 workspace/RULES.md（英文 RULES.en.md），实体表写法见 workspace/ENTITIES.md（英文 ENTITIES.en.md）。
// 用法：node scripts/ws.mjs <命令> [参数] [--root <工作目录>] [--lang zh|en]
//   init                         在工作目录铺底座（已有文件不覆盖），没有 git 就 git init
//   add-pack <包名>              把职业包的实体表并进 entities/schema.json（同名表不覆盖）
//   packs                        列出可用职业包
//   new-project <slug>           建 projects/P<号>-<slug>/
//   new-task <slug> [P号|项目名] 建任务，省略项目则挂 P00-misc
//   finish-task <任务目录>       标完成并移到 archive/ 镜像位置
//   check                        校验实体表：编号重复、关联断链、缺必填、日期格式
//   scan [--json] [--stale-days 60]  只读体检，列出可整理的信号，给运维管家用
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME, KIT, argv, fill, langOf, loadConfig, today } from './lib.mjs';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = existsSync(join(KIT, 'workspace')) ? join(KIT, 'workspace') : join(SRC, 'workspace');
const opt = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--root', '--stale-days', '--lang'].includes(argv[i - 1])));
const cmd = pos[0];
const cfg = loadConfig({ required: false }) || { kit: KIT };
const langArg = opt('--lang');
if (langArg && !['zh', 'en'].includes(langArg)) {
  console.error('--lang must be zh or en');
  process.exit(2);
}
const lang = langArg || langOf(cfg);
const en = lang === 'en';
const ROOT = resolve((opt('--root') || cfg.workRoot || process.cwd()).replace(/^~(?=$|[\\/])/, HOME));
const DATE = today(cfg.timezone);

const die = (m) => {
  console.error(m);
  process.exit(2);
};
const readJSON = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
const writeJSON = (p, v) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
};
const git = (args, cwd = ROOT) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const isGit = () => git(['rev-parse', '--is-inside-work-tree']).stdout?.trim() === 'true';

function localizeTable(t) {
  const fields = {};
  for (const [fk, fv] of Object.entries(t.fields || {})) {
    const f = { ...fv };
    if (en && f.label_en) f.label = f.label_en;
    delete f.label_en;
    fields[fk] = f;
  }
  const res = { ...t, fields };
  if (en && res.label_en) res.label = res.label_en;
  if (en && res.purpose_en) res.purpose = res.purpose_en;
  delete res.label_en;
  delete res.purpose_en;
  return res;
}

// ---------- 编号 ----------
function maxCode(letter) {
  let max = 0;
  const scan = (s) => {
    for (const m of s.matchAll(new RegExp(`\\b${letter}(\\d+)\\b`, 'g'))) max = Math.max(max, Number(m[1]));
  };
  const codes = join(ROOT, 'assets', 'codes.md');
  if (existsSync(codes)) scan(readFileSync(codes, 'utf8'));
  const walk = (d, depth) => {
    if (!existsSync(d) || depth > 3) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      scan(e.name.match(new RegExp(`^${letter}\\d+`))?.[0] || '');
      walk(join(d, e.name), depth + 1);
    }
  };
  walk(join(ROOT, 'projects'), 0);
  walk(join(ROOT, 'archive'), 0);
  return max;
}
const pad = (n) => String(n).padStart(2, '0');
function register(code, path) {
  const f = join(ROOT, 'assets', 'codes.md');
  if (!existsSync(f)) {
    writeFileSync(f, en ? '# Code Registry\n\n| Code | Path |\n|---|---|\n' : '# 编号注册表\n\n| 编号 | 路径 |\n|---|---|\n');
  }
  writeFileSync(f, readFileSync(f, 'utf8').replace(/\n*$/, '\n') + `| ${code} | ${path} |\n`);
}
function findProject(q) {
  const dir = join(ROOT, 'projects');
  const all = existsSync(dir) ? readdirSync(dir).filter((n) => /^P\d+/.test(n)) : [];
  if (!q) return all.find((n) => n.startsWith('P00-')) || die(en ? 'Missing P00-misc; run ws.mjs init first' : '没有 P00-misc，先跑 init');
  const hit = all.filter((n) => n === q || n.split('-')[0] === q.toUpperCase() || n.includes(q));
  if (hit.length !== 1) {
    die(hit.length ? (en ? `Ambiguous project: ${hit.join(', ')}` : `项目不唯一：${hit.join(', ')}`) : en ? `Project not found: ${q}` : `找不到项目：${q}`);
  }
  return hit[0];
}
const slugOk = (s) => (s && /^[a-z0-9][a-z0-9-]*$/.test(s) ? s : die(en ? 'slug must use only lowercase letters, digits, and hyphens' : 'slug 只能用小写字母、数字和连字符'));

// ---------- 命令 ----------
function init() {
  const sk = join(ENGINE, en && existsSync(join(ENGINE, 'skeleton-en')) ? 'skeleton-en' : 'skeleton');
  const created = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const from = join(d, e.name);
      let rel = relative(sk, from);
      if (rel === 'gitignore') rel = '.gitignore';
      const to = join(ROOT, rel);
      if (e.isDirectory()) {
        mkdirSync(to, { recursive: true });
        walk(from);
      } else if (!existsSync(to)) {
        const txt = readFileSync(from, 'utf8');
        writeFileSync(
          to,
          /\.(md|json)$/.test(e.name) ? fill(txt, { ...cfg, lang, owner: cfg.owner || (en ? 'Owner' : '主人') }) : txt
        );
        created.push(rel);
      }
    }
  };
  mkdirSync(ROOT, { recursive: true });
  walk(sk);
  if (!isGit()) git(['init', '-q']);
  console.log(
    created.length
      ? en
        ? `Initialized ${created.length} file(s) in ${ROOT}:\n  ${created.join('\n  ')}`
        : `已在 ${ROOT} 铺好 ${created.length} 个文件：\n  ${created.join('\n  ')}`
      : en
        ? `${ROOT} already has all base files; nothing added`
        : `${ROOT} 底座齐全，没有新增文件`
  );
}

function packs() {
  const dir = join(ENGINE, 'packs');
  for (const n of readdirSync(dir)) {
    const p = join(dir, n, 'pack.json');
    if (!existsSync(p)) continue;
    const pk = readJSON(p);
    const label = en ? pk.label_en || pk.label : pk.label;
    const tbls = Object.entries(pk.tables)
      .map(([k, t]) => `${en ? t.label_en || t.label : t.label}(${k})`)
      .join(en ? ', ' : '、');
    console.log(`${n}\t${label}\t${tbls}`);
  }
}

function addPack(name) {
  const p = join(ENGINE, 'packs', name || '', 'pack.json');
  if (!name || !existsSync(p)) die(en ? `Unknown pack: ${name}. Run ws.mjs packs to list available packs.` : `没有这个包：${name}。可用的包跑 ws.mjs packs 看`);
  const pk = readJSON(p);
  const pkLabel = en ? pk.label_en || pk.label : pk.label;
  const sp = join(ROOT, 'entities', 'schema.json');
  const schema = readJSON(sp, { version: 1, tables: {} });
  const usedPrefix = new Set(Object.values(schema.tables).map((t) => t.prefix));
  const added = [];
  for (const [k, raw] of Object.entries(pk.tables)) {
    if (schema.tables[k]) continue;
    const t = localizeTable(raw);
    if (usedPrefix.has(t.prefix)) die(en ? `Prefix ${t.prefix} is already in use; change pack or table first` : `前缀 ${t.prefix} 已被占用，改包或改表后再加`);
    schema.tables[k] = t;
    usedPrefix.add(t.prefix);
    if (!existsSync(join(ROOT, t.file))) writeJSON(join(ROOT, t.file), []);
    added.push(`${t.label}(${k})`);
  }
  writeJSON(sp, schema);
  console.log(
    added.length
      ? en
        ? `Added pack "${pkLabel}": ${added.join(', ')}. Remember to document them in entities/README.md.`
        : `已加 ${pkLabel} 包：${added.join('、')}。记得在 entities/README.md 补一行说明`
      : en
        ? `All tables from pack "${pkLabel}" already exist.`
        : `${pkLabel} 包的表都已存在`
  );
}

function newProject(slug) {
  slugOk(slug);
  const code = `P${pad(maxCode('P') + 1)}`;
  const name = `${code}-${slug}`;
  const d = join(ROOT, 'projects', name);
  mkdirSync(join(d, 'tasks'), { recursive: true });
  writeFileSync(
    join(d, 'progress.md'),
    en
      ? `---\ntype: project\ncode: ${code}\nslug: ${slug}\nstatus: active\ncreated: ${DATE}\n---\n\n# ${name}\n\n## Progress\n`
      : `---\ntype: project\ncode: ${code}\nslug: ${slug}\nstatus: active\ncreated: ${DATE}\n---\n\n# ${name}\n\n## 进展\n`
  );
  writeFileSync(
    join(d, 'plan.md'),
    en ? `# ${name} Plan\n\n## Goals\n\n## Milestones\n` : `# ${name} 计划\n\n## 目标\n\n## 关键节点\n`
  );
  register(code, `projects/${name}`);
  console.log(en ? `Created ${code}: projects/${name}` : `已建 ${code}：projects/${name}`);
}

function newTask(slug, proj) {
  slugOk(slug);
  const p = findProject(proj);
  const code = `T${pad(maxCode('T') + 1)}`;
  const name = `${code}-${DATE}-${slug}`;
  const d = join(ROOT, 'projects', p, 'tasks', name);
  mkdirSync(d, { recursive: true });
  writeFileSync(
    join(d, 'progress.md'),
    en
      ? `---\ntype: task\ncode: ${code}\nslug: ${DATE}-${slug}\nproject: ${p}\nstatus: in-progress\ncreated: ${DATE}\nnext_at:\nrecur:\nrelates:\n---\n\n# ${code} ${slug}\n\n## Background\n\n## Progress\n\n## Deliverables\n`
      : `---\ntype: task\ncode: ${code}\nslug: ${DATE}-${slug}\nproject: ${p}\nstatus: in-progress\ncreated: ${DATE}\nnext_at:\nrecur:\nrelates:\n---\n\n# ${code} ${slug}\n\n## 背景\n\n## 进展\n\n## 交付\n`
  );
  register(code, `projects/${p}/tasks/${name}`);
  console.log(en ? `Created ${code} under ${p}: projects/${p}/tasks/${name}` : `已建 ${code}，挂在 ${p}：projects/${p}/tasks/${name}`);
}

function finishTask(path) {
  if (!path) die(en ? 'Task directory path is required' : '要给任务目录');
  const src = resolve(ROOT, path);
  const rel = relative(join(ROOT, 'projects'), src);
  if (rel.startsWith('..') || !rel.split(sep).includes('tasks')) die(en ? 'Path must be a task folder under projects/' : '不是 projects/ 下的任务目录');
  const pf = join(src, 'progress.md');
  if (existsSync(pf)) writeFileSync(pf, readFileSync(pf, 'utf8').replace(/^status:.*$/m, 'status: done'));
  const dst = join(ROOT, 'archive', rel);
  mkdirSync(dirname(dst), { recursive: true });
  if (isGit() && git(['mv', src, dst]).status === 0) {
    /* git mv 成功 */
  } else renameSync(src, dst);
  const codes = join(ROOT, 'assets', 'codes.md');
  if (existsSync(codes)) writeFileSync(codes, readFileSync(codes, 'utf8').split(`projects/${rel.split(sep).join('/')}`).join(`archive/${rel.split(sep).join('/')}`));
  console.log(en ? `Archived to archive/${rel.split(sep).join('/')}` : `已归档到 archive/${rel.split(sep).join('/')}`);
}

// ---------- 实体表 ----------
function loadEntities() {
  const schema = readJSON(join(ROOT, 'entities', 'schema.json'), null);
  if (!schema) return { schema: null, data: {} };
  const data = {};
  for (const [k, t] of Object.entries(schema.tables)) {
    if (t.snapshot) continue; // 只读快照（格式不定），只登记不校验
    const f = join(ROOT, t.file);
    try {
      data[k] = existsSync(f) ? readJSON(f) : null;
    } catch (e) {
      data[k] = { error: e.message };
    }
  }
  return { schema, data };
}

function checkIssues() {
  const { schema, data } = loadEntities();
  if (!schema) return [{ kind: 'no-schema', msg: en ? 'Missing entities/schema.json' : '没有 entities/schema.json' }];
  const out = [];
  const ids = {};
  for (const [k, rows] of Object.entries(data)) {
    const t = schema.tables[k];
    if (rows === null) {
      out.push({ kind: 'missing-file', table: k, msg: en ? `${t.file} not found` : `${t.file} 不存在` });
      continue;
    }
    if (!Array.isArray(rows)) {
      out.push({ kind: 'bad-file', table: k, msg: en ? `${t.file} is not a JSON array${rows.error ? ': ' + rows.error : ''}` : `${t.file} 不是数组${rows.error ? '：' + rows.error : ''}` });
      continue;
    }
    ids[k] = new Set();
    for (const r of rows) {
      if (r.id == null) continue; // 老表可能没有 id，原地登记的允许
      if (ids[k].has(r.id)) out.push({ kind: 'dup-id', table: k, id: r.id, msg: en ? `Duplicate id in ${k}: ${r.id}` : `${k} 编号重复：${r.id}` });
      ids[k].add(r.id);
    }
  }
  for (const [k, rows] of Object.entries(data)) {
    if (!Array.isArray(rows)) continue;
    const t = schema.tables[k];
    for (const r of rows) {
      const who = r.id || r.name || r.title || JSON.stringify(r).slice(0, 40);
      for (const [f, def] of Object.entries(t.fields || {})) {
        const v = r[f];
        if (def.required && (v == null || v === '')) out.push({ kind: 'missing-required', table: k, id: who, msg: en ? `${k} ${who} missing required field ${f}` : `${k} ${who} 缺 ${f}` });
        if (v == null || v === '') continue;
        if (def.ref && ids[def.ref]) {
          for (const x of [].concat(v)) if (!ids[def.ref].has(x)) out.push({ kind: 'broken-ref', table: k, id: who, msg: en ? `${k} ${who} field ${f} points to missing ${x}` : `${k} ${who} 的 ${f} 指向不存在的 ${x}` });
        }
        if (f.endsWith('_date') && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) out.push({ kind: 'bad-date', table: k, id: who, msg: en ? `${k} ${who} field ${f} is not YYYY-MM-DD: ${v}` : `${k} ${who} 的 ${f} 不是 YYYY-MM-DD：${v}` });
      }
    }
  }
  return out;
}

function check() {
  const issues = checkIssues();
  if (!issues.length) return console.log(en ? 'Entity check passed' : '实体表校验通过');
  for (const i of issues) console.log('✗ ' + i.msg);
  process.exit(1);
}

// ---------- 体检 ----------
const SKIP = new Set(['.git', 'node_modules', 'archive', '.worktrees', '.venv', 'dist', 'build']);
function mdFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) mdFiles(p, out);
    else if (e.name.endsWith('.md') && statSync(p).size < 2_000_000) out.push(p);
  }
  return out;
}
const normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, '')
    .replace(/(有限责任公司|股份有限公司|有限公司|集团|公司|co\.?,? ?ltd\.?|ltd\.?|inc\.?|limited|corp\.?|sdn\.? bhd\.?|pte\.? ltd\.?)/g, '')
    .replace(/[\s\-_.,，。·'"]/g, '');

function scan() {
  const staleDays = Number(opt('--stale-days', 60));
  const rel = (p) => relative(ROOT, p).split(sep).join('/');
  const signals = { root: ROOT, date: DATE, entityIssues: checkIssues(), duplicates: [], similarTables: [], scatteredContacts: [], staleProjects: [], staleTasks: [], inbox: null };

  // 实体表内疑似重复
  const { schema, data } = loadEntities();
  for (const [k, rows] of Object.entries(data)) {
    if (!Array.isArray(rows)) continue;
    const by = new Map();
    for (const r of rows) {
      const n = normName(r.name || r.title);
      if (n.length < 2) continue;
      by.set(n, [...(by.get(n) || []), r.id || r.name || r.title]);
    }
    for (const [n, list] of by) if (list.length > 1) signals.duplicates.push({ table: k, key: n, records: list });
  }

  // md 表格：表头相似的跨文件分组，提示可以合成实体表
  const files = mdFiles(join(ROOT, 'projects')).concat(mdFiles(join(ROOT, 'assets')), mdFiles(join(ROOT, 'inbox')));
  const tables = [];
  const emailRe = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
  const phoneRe = /(?<!\d)(?:\+?86[ -]?)?1[3-9]\d{9}(?!\d)|\+\d{2,3}[ -]?\d{3,4}[ -]?\d{3,4}[ -]?\d{0,4}/g;
  for (const f of files) {
    const txt = readFileSync(f, 'utf8');
    const lines = txt.split('\n');
    for (let i = 0; i + 1 < lines.length; i++) {
      if (/^\s*\|.*\|\s*$/.test(lines[i]) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const head = lines[i].split('|').map((s) => s.trim().toLowerCase()).filter(Boolean);
        let rows = 0;
        for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]); j++) rows++;
        if (head.length >= 3 && rows >= 2) tables.push({ file: rel(f), head, rows });
      }
    }
    const emails = new Set(txt.match(emailRe) || []);
    const phones = new Set(txt.match(phoneRe) || []);
    // 日志类目录（mail-log 之类）本来就满是联系方式，不算散落
    if (emails.size + phones.size >= 3 && !/(^|\/)[^/]*-?log(s)?\//.test(rel(f))) signals.scatteredContacts.push({ file: rel(f), emails: emails.size, phones: phones.size });
  }
  const used = new Set();
  for (let a = 0; a < tables.length; a++) {
    if (used.has(a)) continue;
    const group = [tables[a]];
    const A = new Set(tables[a].head);
    for (let b = a + 1; b < tables.length; b++) {
      if (used.has(b) || group.some((g) => g.file === tables[b].file)) continue;
      // 同一篇稿子的不同版本（article.v2.md、xxx-draft.md）不算
      const stem = (f) => f.replace(/([.-](v\d+|draft|long|old|bak)[\w-]*)+(?=\.md$)/i, '');
      if (stem(tables[b].file) === stem(tables[a].file) || group.some((g) => stem(g.file) === stem(tables[b].file))) continue;
      const B = tables[b].head;
      const inter = B.filter((h) => A.has(h)).length;
      if (inter / new Set([...A, ...B]).size >= 0.6) {
        group.push(tables[b]);
        used.add(b);
      }
    }
    if (group.length > 1) {
      signals.similarTables.push({
        head: tables[a].head,
        files: group.map((g) => (en ? `${g.file} (${g.rows} rows)` : `${g.file}（${g.rows} 行）`)),
      });
    }
  }
  signals.scatteredContacts.sort((x, y) => y.emails + y.phones - (x.emails + x.phones));

  // 长期没动的项目和任务（看 git 最后提交，不是 git 仓库就看文件时间）
  const lastTouch = (d) => {
    const r = isGit() ? git(['log', '-1', '--format=%cs', '--', d]).stdout.trim() : '';
    return r || new Date(statSync(d).mtimeMs).toLocaleDateString('en-CA');
  };
  const ageDays = (s) => Math.floor((Date.parse(DATE) - Date.parse(s)) / 864e5);
  const status = (f) => (existsSync(f) ? readFileSync(f, 'utf8').match(/^status:\s*(\S+)/m)?.[1] : undefined);
  const pdir = join(ROOT, 'projects');
  for (const p of existsSync(pdir) ? readdirSync(pdir) : []) {
    const d = join(pdir, p);
    if (!statSync(d).isDirectory() || p.startsWith('P00-')) continue;
    const last = lastTouch(d);
    if (ageDays(last) >= staleDays) signals.staleProjects.push({ project: p, last, days: ageDays(last), status: status(join(d, 'progress.md')) });
    const td = join(d, 'tasks');
    for (const t of existsSync(td) ? readdirSync(td) : []) {
      const tp = join(td, t);
      if (!statSync(tp).isDirectory()) continue;
      const st = status(join(tp, 'progress.md'));
      const tl = lastTouch(tp);
      if (st === 'done' || ageDays(tl) >= staleDays) signals.staleTasks.push({ task: `${p}/tasks/${t}`, last: tl, days: ageDays(tl), status: st });
    }
  }
  const inbox = join(ROOT, 'inbox');
  if (existsSync(inbox)) {
    const items = readdirSync(inbox).filter((n) => !n.startsWith('.'));
    const oldest = items.map((n) => lastTouch(join(inbox, n))).sort()[0];
    signals.inbox = { count: items.length, oldest: oldest || null };
  }
  signals.entityTables = schema ? Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v.length : null])) : null;

  if (argv.includes('--json')) return console.log(JSON.stringify(signals, null, 2));
  const s = signals;
  if (en) {
    console.log(`Workspace scan ${s.root} (${s.date})`);
    console.log(`Entity tables: ${s.entityTables ? Object.entries(s.entityTables).map(([k, n]) => `${k} ${n ?? 'missing file'}`).join(', ') : 'no entities/schema.json yet'}`);
    console.log(`Validation issues: ${s.entityIssues.length}${s.entityIssues.slice(0, 5).map((i) => '\n  ✗ ' + i.msg).join('')}`);
    console.log(`Possible duplicate records: ${s.duplicates.length}${s.duplicates.slice(0, 5).map((d) => `\n  ${d.table}: ${d.records.join(' / ')}`).join('')}`);
    console.log(`Markdown tables with similar headers: ${s.similarTables.length}${s.similarTables.slice(0, 5).map((g) => `\n  [${g.head.join('|')}] ${g.files.join(', ')}`).join('')}`);
    console.log(`Files with scattered contacts: ${s.scatteredContacts.length}${s.scatteredContacts.slice(0, 5).map((c) => `\n  ${c.file} (emails ${c.emails}, phones ${c.phones})`).join('')}`);
    console.log(`Projects untouched for >=${staleDays}d: ${s.staleProjects.length}${s.staleProjects.slice(0, 8).map((p) => `\n  ${p.project} (${p.days}d, ${p.status || 'no status'})`).join('')}`);
    console.log(`Done/unarchived or stale tasks: ${s.staleTasks.length}`);
    if (s.inbox) console.log(`Inbox: ${s.inbox.count} item(s), oldest ${s.inbox.oldest || '-'}`);
  } else {
    console.log(`工作目录体检 ${s.root}（${s.date}）`);
    console.log(`实体表：${s.entityTables ? Object.entries(s.entityTables).map(([k, n]) => `${k} ${n ?? '缺文件'}`).join('，') : '还没有 entities/schema.json'}`);
    console.log(`校验问题 ${s.entityIssues.length} 条${s.entityIssues.slice(0, 5).map((i) => '\n  ✗ ' + i.msg).join('')}`);
    console.log(`疑似重复记录 ${s.duplicates.length} 组${s.duplicates.slice(0, 5).map((d) => `\n  ${d.table}：${d.records.join(' / ')}`).join('')}`);
    console.log(`表头相似的 md 表格 ${s.similarTables.length} 组${s.similarTables.slice(0, 5).map((g) => `\n  [${g.head.join('|')}] ${g.files.join('，')}`).join('')}`);
    console.log(`联系方式散在 md 里的文件 ${s.scatteredContacts.length} 个${s.scatteredContacts.slice(0, 5).map((c) => `\n  ${c.file}（邮箱 ${c.emails}，电话 ${c.phones}）`).join('')}`);
    console.log(`${staleDays} 天没动的项目 ${s.staleProjects.length} 个${s.staleProjects.slice(0, 8).map((p) => `\n  ${p.project}（${p.days} 天，${p.status || '无状态'}）`).join('')}`);
    console.log(`已完成未归档或久未动的任务 ${s.staleTasks.length} 个`);
    if (s.inbox) console.log(`inbox ${s.inbox.count} 个，最早 ${s.inbox.oldest || '-'}`);
  }
}

const cmds = {
  init,
  packs,
  'add-pack': () => addPack(pos[1]),
  'new-project': () => newProject(pos[1]),
  'new-task': () => newTask(pos[1], pos[2]),
  'finish-task': () => finishTask(pos[1]),
  check,
  scan,
};
if (!cmds[cmd]) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(cmd ? 2 : 0);
}
cmds[cmd]();
