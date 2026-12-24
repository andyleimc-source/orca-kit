// 公共函数：读配置、调 orca CLI、填占位符。Mac / Windows / Linux 通用。
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = homedir();
export const KIT = process.env.ORCA_KIT_HOME || join(HOME, '.orca-kit');
export const CONFIG_PATH = join(KIT, 'config.json');
export const STATE_DIR = join(KIT, 'state');
export const BOTS_DIR = process.env.ORCA_BOTS_DIR || join(HOME, '.orca', 'bots');
export const WORK_BOT = '工作执行官';
export const OPS_BOT = '运维管家';
export const BOT_NAMES = {
  zh: { work: WORK_BOT, ops: OPS_BOT },
  en: { work: 'Work Chief', ops: 'Ops Guard' },
};

export const argv = process.argv.slice(2);
export const DRY = argv.includes('--dry-run');

export function langOf(cfg) {
  return cfg?.lang === 'en' ? 'en' : 'zh';
}

export function botNames(cfg) {
  return BOT_NAMES[langOf(cfg)];
}

export function loadConfig({ required = true } = {}) {
  if (!existsSync(CONFIG_PATH)) {
    if (!required) return null;
    console.error(`没找到 ${CONFIG_PATH}，先跑 install-kit.mjs`);
    process.exit(2);
  }
  return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
}

export function fill(text, cfg) {
  const bots = botNames(cfg);
  const en = langOf(cfg) === 'en';
  const map = {
    OWNER: cfg.owner,
    WORK_ROOT: cfg.workRoot,
    KIT: cfg.kit || KIT,
    NODE: cfg.node || process.execPath,
    TZ: cfg.timezone,
    VERSION: cfg.version,
    WORK_BOT: bots.work,
    OPS_BOT: bots.ops,
    WORKDAY_MODE: en
      ? cfg.workdayMode === 'cn'
        ? 'China statutory workdays (with makeup days)'
        : 'Monday–Friday'
      : cfg.workdayMode === 'cn'
        ? '中国法定工作日（含调休）'
        : '周一到周五',
    DATE: today(cfg.timezone),
  };
  return text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in map && map[k] != null ? String(map[k]) : m));
}

export function today(tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function orcaBin() {
  if (process.env.ORCA_BIN) return process.env.ORCA_BIN;
  // install-kit 记下的绝对路径：precheck 环境 PATH 很短时靠它
  try {
    const saved = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')).orcaBin;
    if (saved && existsSync(saved)) return saved;
  } catch {}
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['orca'], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim().split(/\r?\n/)[0];
  const mac = '/Applications/Orca.app/Contents/Resources/bin/orca';
  if (existsSync(mac)) return mac;
  // Orca 跑 precheck 时 PATH 很短，which 可能找不到：再试几个常见位置
  for (const p of ['/opt/homebrew/bin/orca', '/usr/local/bin/orca']) if (existsSync(p)) return p;
  return 'orca';
}
export const ORCA = orcaBin();

function winQuote(a) {
  return /[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a;
}

// 跑 orca 命令。写操作在 --dry-run 时只打印。
export function orca(args, { json = false, write = false, allowFail = false } = {}) {
  const full = json ? [...args, '--json'] : args;
  if (write && DRY) {
    console.log('[dry-run] orca ' + full.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' '));
    return json ? { ok: true, result: {} } : '';
  }
  const isWin = process.platform === 'win32';
  const r = isWin
    ? spawnSync([ORCA, ...full].map(winQuote).join(' '), { encoding: 'utf8', shell: true, timeout: 90_000 })
    : spawnSync(ORCA, full, { encoding: 'utf8', timeout: 90_000 });
  if (r.error || r.status !== 0) {
    if (allowFail) return null;
    console.error(`orca ${args.slice(0, 3).join(' ')} 失败：${(r.stderr || r.error?.message || '').trim()}`);
    process.exit(1);
  }
  if (!json) return r.stdout;
  try {
    return parseJson(r.stdout);
  } catch {
    if (allowFail) return null;
    console.error(`orca ${args.slice(0, 3).join(' ')} 输出不是 JSON`);
    process.exit(1);
  }
}

export function listAutomations() {
  return orca(['automations', 'list'], { json: true })?.result?.automations || [];
}

export function listBots() {
  return orca(['bot', 'list'], { json: true })?.result?.bots || [];
}

// 带时区偏移的 ISO 时间，如 2026-01-01T09:00:00+08:00
export function isoLocal(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

// orca --json 有时单行、有时（--full 等）多行缩进，前面还可能混着提示行：整段解析，失败就从第一个 { 起再试。
export function parseJson(text) {
  const t = String(text || '').trim();
  try {
    return JSON.parse(t);
  } catch {
    const i = t.indexOf('{');
    if (i < 0) throw new Error('not json');
    return JSON.parse(t.slice(i));
  }
}

export function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(metaUrl));
  }
}

// 闸门、守护的运行记录（零 token 脚本，只追加）：~/.orca-kit/state/gates.log，每行「时间 \t 来源 \t …」
export function gateLog(source, ...fields) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    appendFileSync(join(STATE_DIR, 'gates.log'), [ts, source, ...fields.map(String)].join('\t') + '\n');
  } catch {}
}

// 给 orca 的 --precheck 用：绝对路径的 node + 脚本。Orca 跑 precheck 时 PATH 很短，所以一律写绝对路径。
export function nodeCmd(cfg, script, ...args) {
  const q = (p) => `"${p}"`;
  return [q(cfg.node || process.execPath), q(join(cfg.kit || KIT, 'scripts', script)), ...args].join(' ');
}

// ---- 值班说明扫描（bot-duty 和对账闸门共用）----
const SKIP_DIRS = new Set(['.git', 'node_modules', 'archive', '.archive', 'dist', 'build', '.venv', '.next']);

export function walkMd(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walkMd(p, out);
    } else if (e.isFile() && e.name.endsWith('.md')) {
      try {
        if (statSync(p).size < 2_000_000) out.push(p);
      } catch {
        continue;
      }
    }
  }
  return out;
}

export function parseDuty(text) {
  const lines = text.split(/\r?\n/);
  const sections = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^#{2,3}\s*(?:值班说明|Duty(?:\s+Schedule|\s+Spec)?)\s*$/i.test(lines[i])) continue;
    const fields = {};
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      const m = lines[j].match(/^\s*[-*]\s*([^：:]+)[：:]\s*(.*)$/);
      if (m) {
        const k = m[1].trim();
        const sepChar = /^[\x00-\x7F]+$/.test(k) ? '; ' : '；';
        fields[k] = fields[k] ? `${fields[k]}${sepChar}${m[2].trim()}` : m[2].trim();
      }
    }
    sections.push(fields);
  }
  return sections;
}

export function scanDuty(root, en = false) {
  const found = [];
  for (const f of walkMd(root)) {
    const text = readFileSync(f, 'utf8');
    if (!/值班说明|Duty/i.test(text)) continue;
    for (const fields of parseDuty(text)) {
      const rel = relative(root, f);
      const project = rel.includes(sep) ? rel.split(sep).slice(0, -1).join('/') : en ? '(root)' : '(根目录)';
      found.push({ project, file: f, ...fields });
    }
  }
  return found;
}

// 找 Bot 的文件夹（按 bot.json 的 name）
export function findBotDir(name) {
  if (!existsSync(BOTS_DIR)) return null;
  for (const d of readdirSync(BOTS_DIR)) {
    const f = join(BOTS_DIR, d, 'bot.json');
    if (existsSync(f)) {
      try {
        if (JSON.parse(readFileSync(f, 'utf8')).name === name) return join(BOTS_DIR, d);
      } catch {}
    }
  }
  return null;
}

// 指定时区的本地时间部件
export function zonedParts(date, tz) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || undefined, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, wd: o.weekday };
}

// 把「2026-12-20 10:00」（按给定时区的墙上时间）或带偏移的 ISO 串转成带偏移的 ISO 串
export function toIsoInZone(input, tz) {
  const m = String(input).trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return String(input).trim(); // 已带偏移或 Z，原样交给 orca
  const [y, mo, d, h, mi, s] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)];
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const z = zonedParts(new Date(guess), tz);
    guess += wall - Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi, z.s);
  }
  const off = Math.round((wall - guess) / 60000); // 该时区相对 UTC 的分钟数
  const pad = (n) => String(n).padStart(2, '0');
  const sign = off >= 0 ? '+' : '-';
  return `${m[1]}-${m[2]}-${m[3]}T${pad(h)}:${pad(mi)}:${pad(s)}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export const T_CODE = /(?<![A-Za-z0-9])T\d{2,4}(?!\d)/g;
