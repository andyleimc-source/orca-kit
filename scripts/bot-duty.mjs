#!/usr/bin/env node
// bot-duty：管 Bot 的值班（支持中文「值班· / 值班对账· / ## 值班说明」与英文「Duty · / Duty Sync · / ## Duty」）。
//   list                          列出 Bot 和所有值班/对账任务
//   scan [目录]                   扫工作仓库里所有值班说明，输出 JSON（对账时用）
//   sync [--force] [Bot名|all]    立刻跑一次值班对账（值班说明和值班任务都没变就不叫醒 AI，--force 强制）
//   tell [--home] [--from <Bot名>] <Bot名> <话>   一分钟后在该 Bot 的一个新对话里转达一句话（默认新对话；--home 才进主对话）
// 全局：--dry-run 只打印要执行的 orca 写命令
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRY, isMainModule, isoLocal, langOf, listAutomations, listBots, loadConfig, orca, scanDuty } from './lib.mjs';

export function buildTellPrompt({ msg, from = '', where = 'new', en = false }) {
  let say;
  if (from) {
    say = en ? `Reply from "${from}": ${msg}` : `「${from}」转来回音：${msg}`;
  } else if (where === 'chat') {
    say = en
      ? `The owner asked me to relay from another chat: ${msg}`
      : `主人在别的会话里让我转达：${msg}`;
  } else {
    say = en
      ? `The owner asked me to relay from another chat (this is a fresh chat; read the item or memory files mentioned if you need context): ${msg}`
      : `主人在别的会话里让我转达（这是新开的对话，需要上下文就读话里提到的事项卡和记忆）：${msg}`;
  }
  if (where === 'chat') {
    return en
      ? `${say} (Handle this in the current Home chat according to your SOUL, and report to the owner if needed.)`
      : `${say}（请按本 Bot 规则在当前主对话里处理，必要时向主人汇报）`;
  }
  return en
    ? `${say} (Share this with the owner in chat; if it assigns a task, pick it up according to your SOUL.)`
    : `${say}（在对话里把这句话告诉主人；如果这句话是交代任务，就照你的 SOUL 接手处理）`;
}

function main() {
const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
const cmd = args.shift() || 'list';
const cfg = loadConfig({ required: false });
const en = langOf(cfg) === 'en';
const HERE = dirname(fileURLToPath(import.meta.url));

switch (cmd) {
  case 'list': {
    for (const b of listBots()) {
      console.log(en ? `Bot: ${b.name}${b.paused ? ' (paused)' : ''}` : `Bot：${b.name}${b.paused ? '（已暂停）' : ''}`);
    }
    console.log('');
    for (const a of listAutomations()) {
      if (/^(值班·|值班对账·|Duty · |Duty Sync · )/.test(a.name)) {
        const off = a.enabled === false ? (en ? 'disabled' : '停用') : '';
        console.log(`${a.name}  ${off}`.trim());
      }
    }
    break;
  }
  case 'scan': {
    const c = cfg || loadConfig();
    const root = args[0] || c.workRoot;
    if (!existsSync(root)) {
      console.error(en ? `Directory not found: ${root}` : `目录不存在：${root}`);
      process.exit(2);
    }
    const found = scanDuty(root, en);
    console.log(JSON.stringify(found, null, 2));
    break;
  }
  case 'sync': {
    const force = args[0] === '--force';
    if (force) args.shift();
    const target = args[0] || 'all';
    let n = 0;
    for (const a of listAutomations()) {
      const m = a.name.match(/^(?:值班对账·|Duty Sync · )(.+)$/);
      if (!m || (target !== 'all' && target !== m[1])) continue;
      // 手动「立即运行」不走 precheck，闸门放这里：值班说明和值班任务都没变就不叫醒 AI（出错一律放行）
      const g = spawnSync(process.execPath, [join(HERE, 'gates.mjs'), 'reconcile', m[1], ...(force ? ['--force'] : []), ...(DRY ? ['--dry-run'] : [])], { stdio: 'inherit' });
      if (g.status === 1) {
        n++;
        continue;
      }
      orca(['automations', 'run', a.id], { write: true });
      console.log(en ? `Triggered duty sync: ${m[1]} (check its chat for results)` : `已触发对账：${m[1]}（结果看它的对话）`);
      n++;
    }
    if (!n) {
      console.error(en ? `No duty-sync automation found for "${target}"` : `没找到「值班对账·${target}」`);
      process.exit(1);
    }
    break;
  }
  case 'tell': {
    let from = '';
    let where = 'new'; // 默认新对话：别把越滚越长的主对话反复叫醒；话要自包含。确实要接主对话上下文才加 --home
    while (args[0] === '--from' || args[0] === '--home') {
      if (args[0] === '--home') {
        where = 'chat';
        args.shift();
      } else {
        from = args[1];
        args.splice(0, 2);
      }
    }
    const bot = args.shift();
    const msg = args.join(' ');
    if (!bot || !msg) {
      console.error(en ? 'Usage: bot-duty tell [--from <Bot>] <Bot> <message>' : '用法：bot-duty tell [--from <Bot名>] <Bot名> <话>');
      process.exit(2);
    }
    const by = isoLocal(new Date(Date.now() + 60_000));
    const tag = `${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}-${Math.random().toString(36).slice(2, 6)}`; // 含秒加随机，防同分钟撞名
    const name = en ? `Relay · ${tag}` : `转达·${tag}`;
    const prompt = buildTellPrompt({ msg, from, where, en });
    orca(
      ['automations', 'create', '--name', name, '--bot', bot, '--once', '--by', by, '--runs-in', where, '--missed-run-grace-minutes', '10', '--prompt', prompt],
      { write: true }
    );
    const place = where === 'chat' ? (en ? 'Home chat' : '主对话') : en ? 'a new chat' : '新对话';
    console.log(en ? `Scheduled for ${by} in ${place} of "${bot}"` : `已排好：${by} 在「${bot}」的${place}里转达`);
    break;
  }
  default:
    console.log('bot-duty list | scan [dir] | sync [--force] [Bot|all] | tell [--home] [--from <Bot>] <Bot> <message>  [--dry-run]');
    process.exit(1);
}
if (DRY) console.error('(dry-run)');
}

if (isMainModule(import.meta.url)) main();
