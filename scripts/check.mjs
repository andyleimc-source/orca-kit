#!/usr/bin/env node
// 安装自检：配置、Orca 连通、两个 Bot、常驻任务、工作日闸门、两个真相源。全部通过退出码 0。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_PATH, KIT, ORCA, botNames, findBotDir, langOf, listAutomations, listBots, loadConfig, orca } from './lib.mjs';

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

const autos = listAutomations();
const names = new Set(autos.map((a) => a.name));
const tplFile = en ? 'templates/automations.en.json' : 'templates/automations.json';
const tpl = JSON.parse(readFileSync(join(KIT, tplFile), 'utf8')).automations;
for (const a of tpl) {
  ok(names.has(a.name), en ? `Automation "${a.name}"` : `定时任务「${a.name}」`, en ? 'Run install-automations.mjs' : '跑 install-automations.mjs');
}

// 0.4.0+ 的脚本都在、语法能过
const SCRIPTS = ['gates', 'workers', 'worker-guard', 'collab-audit', 'home-rollover', 'patrol', 'bot-once', 'bot-item-new', 'due-scan', 'task-link-cascade', 'duty-ledger', 'wip-guard', 'trust-ladder', 'bot-card', 'worker-accept', 'opt-ledger', 'decay-guard', 'connectors', 'secret-guard', 'outbound-guard', 'rearview'];
for (const sc of SCRIPTS) {
  const f = join(KIT, 'scripts', `${sc}.mjs`);
  const r = existsSync(f) ? spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' }) : { status: 1 };
  ok(r.status === 0, en ? `Script scripts/${sc}.mjs present and valid` : `脚本 scripts/${sc}.mjs 在且语法正确`, en ? 'Re-run install-kit.mjs to refresh the kit files' : '重跑 install-kit.mjs 更新工具文件');
}
// 定时任务：对账带闸门、反复跑的不复用主对话
const reconcile = autos.find((a) => a.name === `值班对账·${work}` || a.name === `Duty Sync · ${work}`);
if (reconcile) {
  ok(
    (reconcile.precheck?.command || '').includes('gates.mjs'),
    en ? 'Duty sync task has its gate (does not wake the AI when nothing changed)' : '值班对账任务带闸门（没变化就不叫醒 AI）',
    en ? 'Run install-automations.mjs --migrate' : '跑 install-automations.mjs --migrate'
  );
}
const chatty = tpl.filter((t) => autos.find((a) => a.name === t.name)?.bot?.runsIn === 'chat').map((t) => t.name);
ok(!chatty.length, en ? 'No standing task reuses the Home chat' : '常驻任务没有复用主对话的', `${chatty.join(', ')} → install-automations.mjs --migrate`);
// Bot 文件夹：手册在 playbooks/，不在 memory/；SOUL 指针块是新版
for (const [bn, soulTpl] of [[work, en ? 'en/work-chief.md' : '工作执行官.md'], [ops, en ? 'en/ops-guard.md' : '运维管家.md']]) {
  const dir = findBotDir(bn);
  if (!dir) continue;
  const fat = ['deadline-playbook.md', 'alert-rules.md'].filter((f) => existsSync(join(dir, 'memory', f))).concat(existsSync(join(dir, 'memory')) ? readdirSync(join(dir, 'memory')).filter((f) => /^reminded-/.test(f)) : []);
  ok(!fat.length, en ? `${bn}: no handbooks or reminder logs left under memory/` : `${bn}：memory/ 下没有残留的手册和提醒记录`, en ? 'Run seed-bots.mjs (moves them to playbooks/ and state/)' : '跑 seed-bots.mjs（会搬到 playbooks/、state/）');
  const soul = existsSync(join(dir, 'SOUL.md')) ? readFileSync(join(dir, 'SOUL.md'), 'utf8') : '';
  const want = readFileSync(join(KIT, 'templates/soul', soulTpl), 'utf8').match(/<!-- orca-kit:pointers v([\d.]+)/)?.[1];
  const have = soul.match(/<!-- orca-kit:pointers v([\d.]+)/)?.[1];
  ok(!soul.includes('orca-bot-kit') || have === want, en ? `${bn}: SOUL pointer block is current (${have || 'none'})` : `${bn}：SOUL 指针块是最新（${have || '无'}）`, en ? 'Run seed-bots.mjs' : '跑 seed-bots.mjs');
}

const wd = spawnSync(process.execPath, [join(KIT, 'scripts', 'workday.mjs')], { encoding: 'utf8' });
ok(
  wd.status === 0 || wd.status === 1,
  en ? `Workday gate works (today: ${(wd.stdout || '').trim()})` : `工作日闸门能跑（今天：${(wd.stdout || '').trim()}）`
);

console.log(bad ? (en ? `\n${bad} check(s) failed` : `\n有 ${bad} 项没通过`) : en ? '\nAll checks passed' : '\n全部通过');
process.exit(bad ? 1 : 0);
