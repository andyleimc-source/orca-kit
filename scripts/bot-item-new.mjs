#!/usr/bin/env node
// bot-item-new：建事项卡片（orca bot item add）之前先跑一遍，查同 Bot 同桶有没有同任务号的未关卡片，免得同一件事开两张。
// 用法：node scripts/bot-item-new.mjs --bot <Bot名> --title <标题> [--force]
//   仅「同一 --bot 且同桶」命中同任务号（2/3/4 位 T 号，如 T12 / T104 / T1001）未关卡才退出 3（除非加 --force）；
//   跨 Bot 同 T 号仅打印提示，不阻断（防不同仓同号互锁）；
//   [提醒] / [Reminder] 前缀单独归入 remind 桶，其余归入 work 桶，提醒卡绝不阻塞拍板卡。
// 本脚本只查不建。可以建了再自己跑 orca bot item add。
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { T_CODE, argv, botNames, loadConfig, orca } from './lib.mjs';

const CLOSED = /^(done|cancel|closed|dropped)/i;
const REMIND_PREFIX_RE = /^\s*\[(?:提醒|Reminder)\]/i;

export function extractTCodes(title) {
  return new Set(String(title || '').match(T_CODE) || []);
}

export function bucketOfTitle(title) {
  return REMIND_PREFIX_RE.test(String(title || '')) ? 'remind' : 'work';
}

export function evaluateDuplicateItems({ bot, title, items, force = false }) {
  const ts = extractTCodes(title);
  const bucket = bucketOfTitle(title);
  if (!ts.size) {
    return { allowed: true, exitCode: 0, ts: [], bucket, sameBotHits: [], otherBotHits: [] };
  }
  const sameBotHits = [];
  const otherBotHits = [];
  for (const it of items || []) {
    if (CLOSED.test(it.status || '')) continue;
    const t2 = extractTCodes(it.title);
    const shared = [...ts].filter((t) => t2.has(t));
    if (!shared.length) continue;
    const itemBucket = bucketOfTitle(it.title);
    const entry = { bot: it.bot, number: it.number, status: it.status, title: it.title, bucket: itemBucket, shared };
    if (it.bot === bot && itemBucket === bucket) sameBotHits.push(entry);
    else if (it.bot !== bot) otherBotHits.push(entry);
  }
  if (!sameBotHits.length || force) {
    return { allowed: true, exitCode: 0, ts: [...ts], bucket, sameBotHits, otherBotHits };
  }
  return { allowed: false, exitCode: 3, ts: [...ts], bucket, sameBotHits, otherBotHits };
}

function main() {
  const cfg = loadConfig();
  const en = cfg.lang === 'en';
  const opt = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const bot = opt('--bot');
  const title = opt('--title');
  const force = argv.includes('--force');
  if (!bot || !title) {
    console.error(en ? 'Usage: bot-item-new --bot <Bot> --title <title> [--force]' : '用法：bot-item-new --bot <Bot名> --title <标题> [--force]');
    process.exit(2);
  }
  const ts = extractTCodes(title);
  if (!ts.size) {
    console.log(en ? 'OK to create (no task code in the title, nothing to dedupe)' : '可以建（标题里没有任务号，无需查重）');
    process.exit(0);
  }

  const allItems = [];
  for (const b of Object.values(botNames(cfg))) {
    let cursor = null;
    for (let page = 0; page < 10; page++) {
      const r = orca(['bot', 'item', 'list', '--bot', b, '--limit', '100', ...(cursor ? ['--cursor', String(cursor)] : [])], { json: true, allowFail: true })?.result;
      if (!r) {
        console.error(en ? `Could not read items of ${b} (treated as creatable; use your judgment)` : `查 ${b} 失败（按能建处理，请自己留意）`);
        break;
      }
      for (const it of r.items || []) allItems.push({ ...it, bot: b });
      cursor = r.nextCursor;
      if (!cursor) break;
    }
  }

  const res = evaluateDuplicateItems({ bot, title, items: allItems, force });
  if (res.otherBotHits.length) {
    console.log(
      en
        ? 'Note: other Bot(s) also have open items for the same task code (ignore if different workspace; otherwise verify no duplicate):'
        : '提示：其他 Bot 亦有同任务号未关卡（如属不同仓可忽略，如属同仓请核对勿重开）：'
    );
    for (const h of res.otherBotHits) console.log(`  #${h.number}  ${h.bot}  [${h.status}]  ${h.title}`);
  }
  if (!res.sameBotHits.length) {
    console.log(en ? 'OK to create' : '可以建');
    process.exit(0);
  }
  console.log(
    en
      ? `Open items already exist in the same Bot and bucket (${res.bucket}) for ${res.ts.join(', ')}:`
      : `已有同 Bot 同桶（${res.bucket}）同任务号（${res.ts.join('、')}）的未关卡片：`
  );
  for (const h of res.sameBotHits) console.log(`  #${h.number}  ${h.bot}  [${h.status}]  ${h.title}`);
  if (force) {
    console.log(en ? '--force given: you may create it (confirm it is a different action, not a duplicate)' : '已加 --force，仍可以建（确认这是不同动作，不是重复）');
    process.exit(0);
  }
  console.log(
    en
      ? 'Check whether these are the same job: if yes, progress or reassign the existing item instead of creating a new one; if it is a genuinely different action, rerun with --force.'
      : '先看这些卡是不是同一件事：是就在原卡上推进或转派，不要新建；确实是不同动作再加 --force 重跑。'
  );
  process.exit(3);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) main();
