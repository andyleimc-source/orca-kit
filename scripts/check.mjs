#!/usr/bin/env node
// 安装自检：配置、Orca 连通、两个 Bot、常驻任务、工作日闸门、两个真相源。全部通过退出码 0。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_PATH, KIT, ORCA, botNames, langOf, listAutomations, listBots, loadConfig, orca } from './lib.mjs';

let bad = 0;
const ok = (cond, msg, hint = '') => {
  console.log(`${cond ? '✓' : '✗'} ${msg}${!cond && hint ? `\n    → ${hint}` : ''}`);
  if (!cond) bad++;
};

ok(existsSync(CONFIG_PATH), `Config ${CONFIG_PATH}`, 'Run install-kit.mjs');
const cfg = loadConfig();
const en = langOf(cfg) === 'en';
const { work, ops } = botNames(cfg);

ok(existsSync(cfg.workRoot), en ? `Workspace ${cfg.workRoot}` : `工作仓库 ${cfg.workRoot}`);
if (!existsSync(join(cfg.workRoot, '.git'))) {
  console.log(
    en
      ? '! Note: workspace is not a git repo, so Bots cannot read daily commit logs (not an error)'
      : '! 提醒：工作仓库没用 git 管理，Bot 看不到每日改动记录（不算失败）'
  );
} else {
  ok(true, en ? 'Workspace uses git' : '工作仓库已用 git 管理');
}
ok(existsSync(join(KIT, 'ops')), en ? 'Ops log folder ops/' : '运维记录目录 ops/');

const status = orca(['status'], { json: true, allowFail: true });
ok(!!status, en ? `Orca running (${ORCA})` : `Orca 运行中（${ORCA}）`, en ? 'Open Orca and sign in' : '打开 Orca 应用并登录');
if (!status) process.exit(1);

const bots = new Set(listBots().map((b) => b.name));
for (const b of [work, ops]) {
  ok(bots.has(b), en ? `Bot "${b}"` : `Bot「${b}」`, en ? 'Create in Orca with this exact name' : '在 Orca 里创建，名字必须一字不差');
}

const names = new Set(listAutomations().map((a) => a.name));
const tplFile = en ? 'templates/automations.en.json' : 'templates/automations.json';
const tpl = JSON.parse(readFileSync(join(KIT, tplFile), 'utf8')).automations;
for (const a of tpl) {
  ok(names.has(a.name), en ? `Automation "${a.name}"` : `定时任务「${a.name}」`, en ? 'Run install-automations.mjs' : '跑 install-automations.mjs');
}

const wd = spawnSync(process.execPath, [join(KIT, 'scripts', 'workday.mjs')], { encoding: 'utf8' });
ok(
  wd.status === 0 || wd.status === 1,
  en ? `Workday gate works (today: ${(wd.stdout || '').trim()})` : `工作日闸门能跑（今天：${(wd.stdout || '').trim()}）`
);

console.log(bad ? (en ? `\n${bad} check(s) failed` : `\n有 ${bad} 项没通过`) : en ? '\nAll checks passed' : '\n全部通过');
process.exit(bad ? 1 : 0);
