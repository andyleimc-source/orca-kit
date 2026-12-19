#!/usr/bin/env node
// home-rollover：Bot 的主对话（Home）久了就换新，纯脚本、零 token。
// 为什么：所有审批回调、转达、主人的直接对话都进 Home，越滚越长；对话越长，每次调用重发的历史越多，越慢越贵。
// 换新只丢聊天历史：Bot 的 SOUL、记忆、事项卡片都不受影响。换新前把最后几轮存到 Bot 文件夹 state/prev-home-tail.md 备查。
//   node scripts/home-rollover.mjs status            看两个 Bot 的 Home 静置多久、上次什么时候换的
//   node scripts/home-rollover.mjs run [--dry-run]   换新（全部满足才动手）
// 条件：本地时间凌晨 2 点到 6 点（白天不当面清屏）；Home 静置 ≥ 3 小时；距上次换新 ≥ 7 天（可在 config.json 的 "homeRollover":{"minDays":7,"idleHours":3} 调整）。
// 平时不用手动跑：运维管家的「守护巡逻」每 10 分钟顺带调用一次，凌晨有机会就换。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRY, ORCA, STATE_DIR, argv, botNames, findBotDir, gateLog, loadConfig, orca, readJson, writeJson, zonedParts } from './lib.mjs';

const cfg = loadConfig({ required: false }) || {};
const en = cfg.lang === 'en';
const { minDays = 7, idleHours = 3 } = cfg.homeRollover || {};
const file = join(STATE_DIR, 'home-rollover.json');
const st = readJson(file, {});

function home(bot) {
  const chats = orca(['bot', 'chats', '--bot', bot], { json: true, allowFail: true })?.result?.chats || [];
  const h = chats.find((c) => c.home && !c.closed);
  return h ? { id: h.id, idleH: (Date.now() - Number(h.lastActivityAt || 0)) / 3.6e6 } : null;
}

export function rolloverRound(dry = DRY) {
  const out = [];
  const hour = zonedParts(new Date(), cfg.timezone).h;
  if (!(hour >= 2 && hour < 6)) return [`skip: hour ${hour}, only rolls over 02:00-06:00`];
  for (const bot of Object.values(botNames(cfg))) {
    const h = home(bot);
    if (!h) { out.push(`skip: ${bot} no Home chat found`); continue; }
    const days = (Date.now() - (st[bot] || 0)) / 86400_000;
    if (h.idleH < idleHours) { out.push(`skip: ${bot} idle ${h.idleH.toFixed(1)}h < ${idleHours}h`); continue; }
    if (days < minDays) { out.push(`skip: ${bot} rolled over ${days.toFixed(1)} days ago (< ${minDays})`); continue; }
    if (dry) { out.push(`would: ${bot} idle ${h.idleH.toFixed(1)}h, last rollover ${days > 3650 ? 'never' : days.toFixed(1) + 'd ago'}`); continue; }
    const tail = spawnSync(ORCA, ['agent', 'read', h.id, '--limit', '6'], { encoding: 'utf8', timeout: 60000, shell: process.platform === 'win32' }).stdout || '';
    const dir = findBotDir(bot);
    if (dir) {
      mkdirSync(join(dir, 'state'), { recursive: true });
      writeFileSync(join(dir, 'state', 'prev-home-tail.md'), `# ${bot}: last turns of the previous Home chat (${new Date().toISOString()})\n\n${tail}`);
    }
    const r = spawnSync(ORCA, ['bot', 'new-chat', '--bot', bot, '--json'], { encoding: 'utf8', timeout: 120000, shell: process.platform === 'win32' });
    if (r.status === 0) { st[bot] = Date.now(); writeJson(file, st); }
    gateLog('home-rollover', bot, r.status === 0 ? 'done' : 'fail');
    out.push(`${r.status === 0 ? 'done' : 'FAIL'}: ${bot} new Home chat`);
  }
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const cmd = argv.find((a) => !a.startsWith('--')) || 'status';
  if (cmd === 'status') {
    for (const bot of Object.values(botNames(cfg))) {
      const h = home(bot);
      const last = st[bot] ? `${((Date.now() - st[bot]) / 86400_000).toFixed(1)}d ago` : en ? 'never' : '从未';
      console.log(`${bot}: ` + (h ? (en ? `Home idle ${h.idleH.toFixed(1)}h, last rollover ${last}` : `主对话静置 ${h.idleH.toFixed(1)} 小时，上次换新 ${last}`) : en ? 'no Home chat' : '找不到主对话'));
    }
    console.log(
      en
        ? 'Tip: during the day, start a fresh chat when wrapping up a long thread or switching topics so history does not bloat and get re-sent on every turn.'
        : '提示：白天长对话收尾或换话题时，按需新开对话，避免历史滚胖后每轮反复重算。'
    );
  } else if (cmd === 'run') {
    for (const l of rolloverRound()) console.log(DRY ? `[dry-run] ${l}` : l);
  } else {
    console.log('home-rollover status | run [--dry-run]');
    process.exit(2);
  }
}
