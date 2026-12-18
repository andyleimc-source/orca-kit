#!/usr/bin/env node
// bot-item-new：建事项卡片（orca bot item add）之前先跑一遍，查两个 Bot 有没有同任务号的未关卡片，免得同一件事开两张。
// 用法：node scripts/bot-item-new.mjs --bot <Bot名> --title <标题> [--force]
//   有同任务号（如 T12）的未关卡：列出卡号、Bot、标题，退出码 3，除非加 --force
//   没有，或标题里没有任务号：打印「可以建」，退出码 0
// 本脚本只查不建。可以建了再自己跑 orca bot item add。同一个任务号可能对应不同动作（如两个不同的联系人），确实是不同动作再加 --force。
import { T_CODE, argv, botNames, loadConfig, orca } from './lib.mjs';

const cfg = loadConfig();
const en = cfg.lang === 'en';
const opt = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const title = opt('--title');
if (!opt('--bot') || !title) {
  console.error(en ? 'Usage: bot-item-new --bot <Bot> --title <title> [--force]' : '用法：bot-item-new --bot <Bot名> --title <标题> [--force]');
  process.exit(2);
}
const ts = new Set(title.match(T_CODE) || []);
if (!ts.size) {
  console.log(en ? 'OK to create (no task code in the title, nothing to dedupe)' : '可以建（标题里没有任务号，无需查重）');
  process.exit(0);
}
const CLOSED = /^(done|cancel|closed|dropped)/i;
const hits = [];
for (const b of Object.values(botNames(cfg))) {
  let cursor = null;
  for (let page = 0; page < 10; page++) {
    const r = orca(['bot', 'item', 'list', '--bot', b, '--limit', '100', ...(cursor ? ['--cursor', String(cursor)] : [])], { json: true, allowFail: true })?.result;
    if (!r) {
      console.error(en ? `Could not read items of ${b} (treated as creatable; use your judgment)` : `查 ${b} 失败（按能建处理，请自己留意）`);
      break;
    }
    for (const it of r.items || []) {
      if (CLOSED.test(it.status || '')) continue;
      const shared = [...ts].filter((t) => (it.title || '').match(T_CODE)?.includes(t));
      if (shared.length) hits.push({ bot: b, number: it.number, status: it.status, title: it.title });
    }
    cursor = r.nextCursor;
    if (!cursor) break;
  }
}
if (!hits.length) {
  console.log(en ? 'OK to create' : '可以建');
  process.exit(0);
}
console.log(en ? `Open items already exist for ${[...ts].join(', ')}:` : `已有同任务号（${[...ts].join('、')}）的未关卡片：`);
for (const h of hits) console.log(`  #${h.number}  ${h.bot}  [${h.status}]  ${h.title}`);
if (argv.includes('--force')) {
  console.log(en ? '--force given: you may create it (confirm it is a different action, not a duplicate)' : '已加 --force，仍可以建（确认这是不同动作，不是重复）');
  process.exit(0);
}
console.log(
  en
    ? 'Check whether these are the same job: if yes, progress or reassign the existing item instead of creating a new one; if it is a genuinely different action, rerun with --force.'
    : '先看这些卡是不是同一件事：是就在原卡上推进或转派，不要新建；确实是不同动作再加 --force 重跑。'
);
process.exit(3);
