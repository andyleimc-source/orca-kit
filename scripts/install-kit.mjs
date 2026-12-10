#!/usr/bin/env node
// 把工具装到 ~/.orca-kit，并写配置。可重复跑：工具文件覆盖为新版，config.json 只改传入的字段，ops/ 不动。
// 用法：node scripts/install-kit.mjs --owner <称呼> --work-root <工作仓库绝对路径> [--tz Asia/Shanghai] [--workday cn|weekday] [--dry-run]
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_PATH, DRY, HOME, KIT, argv } from './lib.mjs';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const opt = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};

const old = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {};
const version = readFileSync(join(SRC, 'VERSION'), 'utf8').trim();
const cfg = {
  owner: opt('--owner') ?? old.owner,
  workRoot: opt('--work-root') ?? old.workRoot,
  timezone: opt('--tz') ?? old.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  workdayMode: opt('--workday') ?? old.workdayMode ?? 'cn',
  kit: KIT,
  node: process.execPath,
  version,
  installedAt: old.installedAt ?? new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
if (!cfg.owner || !cfg.workRoot) {
  console.error('缺 --owner 或 --work-root');
  process.exit(2);
}
cfg.workRoot = cfg.workRoot.replace(/^~(?=$|[\\/])/, HOME);
if (!isAbsolute(cfg.workRoot)) cfg.workRoot = resolve(cfg.workRoot);
if (!['cn', 'weekday'].includes(cfg.workdayMode)) {
  console.error('--workday 只能是 cn 或 weekday');
  process.exit(2);
}

if (DRY) {
  console.log('[dry-run] 将安装到', KIT);
  console.log(JSON.stringify(cfg, null, 2));
  process.exit(0);
}

mkdirSync(KIT, { recursive: true });
if (resolve(SRC) !== resolve(KIT)) {
  for (const d of ['docs', 'scripts', 'templates']) cpSync(join(SRC, d), join(KIT, d), { recursive: true });
  for (const f of ['VERSION', 'CHANGELOG.md', 'AGENTS.md']) if (existsSync(join(SRC, f))) cpSync(join(SRC, f), join(KIT, f));
}
writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');

// 运维管家的真相源
const ops = join(KIT, 'ops');
if (!existsSync(ops)) {
  mkdirSync(ops, { recursive: true });
  writeFileSync(join(ops, 'README.md'), '# 运维记录\n\n运维管家的巡检结论按月记在 YYYY-MM.md，已报问题的指纹记在 fingerprints.md。\n');
  if (spawnSync('git', ['init', '-q'], { cwd: ops }).status !== 0) console.log('提醒：ops 目录 git init 失败，检查 git 是否已安装');
}

// 工作仓库不存在就新建一个最小骨架
if (!existsSync(cfg.workRoot)) {
  mkdirSync(join(cfg.workRoot, 'projects'), { recursive: true });
  writeFileSync(
    join(cfg.workRoot, 'README.md'),
    '# 工作仓库\n\n每个项目一个文件夹放在 projects/ 下，里面至少一份 plan.md。\n需要 Bot 定时盯的项目，在任意 md 里加一段「## 值班说明」，格式见 ~/.orca-kit/templates/duty-section.md。\n已结束的项目移到 archive/。\n'
  );
  if (spawnSync('git', ['init', '-q'], { cwd: cfg.workRoot }).status !== 0) console.log('提醒：工作仓库 git init 失败，检查 git 是否已安装');
  console.log('已新建工作仓库', cfg.workRoot);
}

console.log(`已安装 orca-bot-kit ${version} 到 ${KIT}`);
