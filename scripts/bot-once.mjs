#!/usr/bin/env node
// bot-once：Bot 建「一次性定时任务」（提醒、到期复查、定时发送）的唯一入口。
// 用法：node scripts/bot-once.mjs --bot <Bot名> --name <任务名> --at <时间> --prompt <话> [--urgent] [--send-window] [--precheck <命令>] [--dry-run]
//   --at           到点时间：「2026-12-20 10:00」（按 config 里的时区）或带偏移的 ISO（2026-12-20T10:00:00+08:00）
//   --urgent       时效类（会前提醒、定点发送）：错过后最多补跑 15 分钟；不带则 60 分钟
//   --send-window  只在本地时区 9 点到 19 点的工作日才真跑（对外发消息用）；窗口外这次就跳过，不补
//   --precheck     你自己的额外条件，接在窗口闸后面用 && 连起来
// 固定做的事：
//   1 新开对话跑（--runs-in new）。不传 --runs-in 的一次性任务默认跑进主对话，对话越滚越长。
//   2 设错过补跑宽限。Orca 默认 720 分钟，电脑睡醒后会补发早就过时的提醒。
// 成功后打印新任务 id。
import { DRY, argv, loadConfig, nodeCmd, orca, toIsoInZone } from './lib.mjs';

const cfg = loadConfig();
const en = cfg.lang === 'en';
const opt = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const [bot, name, at, prompt] = ['--bot', '--name', '--at', '--prompt'].map(opt);
if (!bot || !name || !at || !prompt) {
  console.error(
    en
      ? 'Usage: bot-once --bot <Bot> --name <name> --at "YYYY-MM-DD HH:MM" --prompt <text> [--urgent] [--send-window] [--precheck <cmd>]'
      : '用法：bot-once --bot <Bot名> --name <任务名> --at "YYYY-MM-DD HH:MM" --prompt <话> [--urgent] [--send-window] [--precheck <命令>]'
  );
  process.exit(2);
}
const by = toIsoInZone(at, cfg.timezone);
if (Number.isNaN(Date.parse(by))) {
  console.error(en ? `Cannot parse time: ${at}` : `看不懂这个时间：${at}`);
  process.exit(2);
}
const grace = argv.includes('--urgent') ? 15 : 60;
const pre = [];
if (argv.includes('--send-window')) pre.push(nodeCmd(cfg, 'gates.mjs', 'window', '--from', '9', '--to', '19', '--workday'));
if (opt('--precheck')) pre.push(opt('--precheck'));
const args = ['automations', 'create', '--name', name, '--bot', bot, '--once', '--by', by, '--runs-in', 'new', '--missed-run-grace-minutes', String(grace), '--prompt', prompt];
if (pre.length) args.push('--precheck', pre.join(' && '));
const out = orca(args, { json: true, write: true });
if (!DRY) console.log(out?.result?.automation?.id || out?.result?.id || 'created');
