#!/usr/bin/env node
// 把工具装到 ~/.orca-kit，并写配置。可重复跑：工具文件覆盖为新版，config.json 只改传入的字段，ops/ 不动。
// 用法：node scripts/install-kit.mjs --owner <称呼> --work-root <工作仓库绝对路径> [--lang zh|en] [--tz Asia/Shanghai] [--workday cn|weekday] [--dry-run]
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_PATH, DRY, HOME, KIT, ORCA, argv } from './lib.mjs';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const opt = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};

const old = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {};
const version = readFileSync(join(SRC, 'VERSION'), 'utf8').trim();
const lang = opt('--lang') ?? old.lang ?? 'zh';
if (!['zh', 'en'].includes(lang)) {
  console.error('--lang must be zh or en (--lang 只能是 zh 或 en)');
  process.exit(2);
}
const en = lang === 'en';
const cfg = {
  owner: opt('--owner') ?? old.owner,
  workRoot: opt('--work-root') ?? old.workRoot,
  lang,
  timezone: opt('--tz') ?? old.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  workdayMode: opt('--workday') ?? old.workdayMode ?? (en ? 'weekday' : 'cn'),
  kit: KIT,
  node: process.execPath,
  orcaBin: isAbsolute(ORCA) ? ORCA : old.orcaBin, // 绝对路径记下来，闸门脚本在 PATH 很短的环境里也找得到 orca
  version,
  installedAt: old.installedAt ?? new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
if (!cfg.owner || !cfg.workRoot) {
  console.error(en ? 'Missing --owner or --work-root' : '缺 --owner 或 --work-root');
  process.exit(2);
}
cfg.workRoot = cfg.workRoot.replace(/^~(?=$|[\\/])/, HOME);
if (!isAbsolute(cfg.workRoot)) cfg.workRoot = resolve(cfg.workRoot);
if (!['cn', 'weekday'].includes(cfg.workdayMode)) {
  console.error(en ? '--workday must be cn or weekday' : '--workday 只能是 cn 或 weekday');
  process.exit(2);
}

if (DRY) {
  console.log(en ? '[dry-run] Would install to' : '[dry-run] 将安装到', KIT);
  console.log(JSON.stringify(cfg, null, 2));
  process.exit(0);
}

mkdirSync(KIT, { recursive: true });
if (resolve(SRC) !== resolve(KIT)) {
  for (const d of ['connectors', 'docs', 'scripts', 'templates', 'workspace']) cpSync(join(SRC, d), join(KIT, d), { recursive: true });
  for (const f of ['VERSION', 'CHANGELOG.md', 'CLAUDE.md', 'AGENTS.md', 'AGENTS.en.md', 'GEMINI.md', 'README.md', 'README.en.md']) {
    if (existsSync(join(SRC, f))) cpSync(join(SRC, f), join(KIT, f));
  }
}
writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');

// 运维管家的真相源
const ops = join(KIT, 'ops');
if (!existsSync(ops)) {
  mkdirSync(ops, { recursive: true });
  writeFileSync(
    join(ops, 'README.md'),
    en
      ? '# Operations Log\n\nOps Guard logs monthly inspection notes to YYYY-MM.md and dedup fingerprints to fingerprints.md.\n'
      : '# 运维记录\n\n运维管家的巡检结论按月记在 YYYY-MM.md，已报问题的指纹记在 fingerprints.md。\n'
  );
  if (spawnSync('git', ['init', '-q'], { cwd: ops }).status !== 0) {
    console.log(en ? 'Note: git init failed in ops/; verify git is installed' : '提醒：ops 目录 git init 失败，检查 git 是否已安装');
  }
}

// 工作目录不存在就按底座新建（ws.mjs init，已有文件不覆盖）
if (!existsSync(cfg.workRoot)) {
  const r = spawnSync(process.execPath, [join(KIT, 'scripts', 'ws.mjs'), 'init', '--root', cfg.workRoot, '--lang', cfg.lang], {
    stdio: 'inherit',
  });
  if (r.status !== 0) {
    console.log(
      en
        ? 'Note: workspace init failed; run node scripts/ws.mjs init manually to inspect'
        : '提醒：工作目录初始化失败，手动跑 node scripts/ws.mjs init 看报错'
    );
  }
}

console.log(en ? `Installed orca-kit ${version} to ${KIT}` : `已安装 orca-kit ${version} 到 ${KIT}`);
