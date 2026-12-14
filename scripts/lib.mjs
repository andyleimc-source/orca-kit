// 公共函数：读配置、调 orca CLI、填占位符。Mac / Windows / Linux 通用。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const HOME = homedir();
export const KIT = process.env.ORCA_KIT_HOME || join(HOME, '.orca-kit');
export const CONFIG_PATH = join(KIT, 'config.json');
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
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['orca'], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim().split(/\r?\n/)[0];
  const mac = '/Applications/Orca.app/Contents/Resources/bin/orca';
  if (existsSync(mac)) return mac;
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
    ? spawnSync([ORCA, ...full].map(winQuote).join(' '), { encoding: 'utf8', shell: true })
    : spawnSync(ORCA, full, { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    if (allowFail) return null;
    console.error(`orca ${args.slice(0, 3).join(' ')} 失败：${(r.stderr || r.error?.message || '').trim()}`);
    process.exit(1);
  }
  if (!json) return r.stdout;
  try {
    return JSON.parse(r.stdout);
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
