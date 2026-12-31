#!/usr/bin/env node
// bot-item-new：建事项卡片（orca bot item add）前查重，支持 T 号、Pxx-<ID> 子号及同联系人基础 P 号回消息查重。
// 用法：node scripts/bot-item-new.mjs --bot <Bot名> --title <标题> [--who <对方>] [--force]
//   仅「同一 --bot 且同桶」命中同编号未关卡才退出 3（除非加 --force）；
//   跨 Bot 同编号仅打印提示，不阻断（防不同仓同号互锁）；
//   [提醒] / [Reminder] 前缀单独归入 remind 桶，其余归入 work 桶，提醒卡绝不阻塞拍板卡。
import { join } from 'node:path';
import { getCardDir } from './bot-card.mjs';
import { T_CODE, argv, botNames, isMainModule, loadConfig, orca, readJson } from './lib.mjs';

const CLOSED = /^(done|cancel|closed|dropped)/i;
const REMIND_PREFIX_RE = /^\s*\[(?:提醒|Reminder)\]/i;
const P_SUB_CODE_RE = /(?<![A-Za-z0-9])P\d{2,4}-(?=[A-Za-z0-9_-]*[A-Za-z0-9])[A-Za-z0-9_-]+/g;
const P_BASE_CODE_RE = /(?<![A-Za-z0-9])P\d{2,4}(?![A-Za-z0-9])/g;
const NON_REPLY_PREFIX_RE = /^\s*(?:拍板|要你动手|看一眼|Decision|Action Needed|FYI)[：:]/i;

export function extractTCodes(title) {
  return new Set(String(title || '').match(T_CODE) || []);
}

export function extractPSubCodes(title) {
  return new Set(String(title || '').match(P_SUB_CODE_RE) || []);
}

export function extractBasePCodes(title) {
  return new Set(String(title || '').match(P_BASE_CODE_RE) || []);
}

export function isReplyCard(title, type) {
  return type === '回消息' || type === 'Reply' || /^\s*(?:回消息|Reply)[：:]/i.test(String(title || ''));
}

export function bucketOfTitle(title) {
  return REMIND_PREFIX_RE.test(String(title || '')) ? 'remind' : 'work';
}

export function evaluateDuplicateItems({ bot, title, items, force = false, who = '' }) {
  const normWho = String(who || '').trim().toLowerCase();
  const ts = extractTCodes(title);
  const pSubs = extractPSubCodes(title);
  const pBases = extractBasePCodes(title);
  const allowBasePWho = Boolean(normWho && pBases.size && !NON_REPLY_PREFIX_RE.test(String(title || '')));
  const bucket = bucketOfTitle(title);

  if (!ts.size && !pSubs.size && !allowBasePWho) {
    return { allowed: true, exitCode: 0, ts: [], codes: [], bucket, sameBotHits: [], otherBotHits: [] };
  }
  const codes = [...ts, ...pSubs, ...(allowBasePWho ? [...pBases].map((p) => `${p}(${normWho})`) : [])];
  const sameBotHits = [];
  const otherBotHits = [];

  for (const it of items || []) {
    if (CLOSED.test(it.status || '')) continue;
    const itemWho = String(it.who || it.recipient || '').trim().toLowerCase();
    const shared = [];

    // 规则 1：T 号（保留不同联系人豁免）
    if (ts.size) {
      const t2 = extractTCodes(it.title);
      const sharedT = [...ts].filter((t) => t2.has(t));
      if (sharedT.length && !(normWho && itemWho && itemWho !== normWho)) {
        shared.push(...sharedT);
      }
    }

    // 规则 2：Pxx-<ID> 子号精确查重（大小写不敏感，不受联系人昵称差异影响）
    let sharedPSubs = [];
    if (pSubs.size) {
      const pSubs2Lower = new Set([...extractPSubCodes(it.title)].map((c) => c.toLowerCase()));
      sharedPSubs = [...pSubs].filter((c) => pSubs2Lower.has(c.toLowerCase()));
      if (sharedPSubs.length) shared.push(...sharedPSubs);
    }

    // 规则 3：同基础 Pxx + 同联系人回消息查重（不拦非回消息拍板卡）
    if (allowBasePWho && itemWho && itemWho === normWho && isReplyCard(it.title, it.type)) {
      const pBases2 = extractBasePCodes(it.title);
      const coveredBase = new Set(sharedPSubs.map((c) => c.split('-')[0]));
      for (const p of pBases) {
        if (pBases2.has(p) && !coveredBase.has(p)) shared.push(`${p}(${normWho})`);
      }
    }

    if (!shared.length) continue;
    const itemBucket = bucketOfTitle(it.title);
    const entry = { bot: it.bot, number: it.number, status: it.status, title: it.title, bucket: itemBucket, shared };
    if (it.bot === bot && itemBucket === bucket) sameBotHits.push(entry);
    else if (it.bot !== bot) otherBotHits.push(entry);
  }

  if (!sameBotHits.length || force) {
    return { allowed: true, exitCode: 0, ts: [...ts], codes, bucket, sameBotHits, otherBotHits };
  }
  return { allowed: false, exitCode: 3, ts: [...ts], codes, bucket, sameBotHits, otherBotHits };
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
  const who = (opt('--who') || '').trim().toLowerCase();
  const force = argv.includes('--force');
  if (!bot || !title) {
    console.error(
      en
        ? 'Usage: bot-item-new --bot <Bot> --title <title> [--who <contact>] [--force]'
        : '用法：bot-item-new --bot <Bot名> --title <标题> [--who <对方>] [--force]'
    );
    process.exit(2);
  }

  const ts = extractTCodes(title);
  const pSubs = extractPSubCodes(title);
  const pBases = extractBasePCodes(title);
  const hasBasePWho = Boolean(who && pBases.size && !NON_REPLY_PREFIX_RE.test(title));
  if (!ts.size && !pSubs.size && !hasBasePWho) {
    console.log(
      en
        ? 'OK to create (no T-code, P sub-code, or base P-code with --who)'
        : '可以建（标题里没有 T 号、P 子号或带 --who 的基础 P 号，无需查重）'
    );
    process.exit(0);
  }

  const idxRaw = readJson(join(getCardDir(), 'index.json'), {});
  const idx = idxRaw?.cards && typeof idxRaw.cards === 'object' ? idxRaw.cards : idxRaw || {};
  const allItems = [];
  for (const b of Object.values(botNames(cfg))) {
    let cursor = null;
    for (let page = 0; page < 10; page++) {
      const r = orca(['bot', 'item', 'list', '--bot', b, '--limit', '100', ...(cursor ? ['--cursor', String(cursor)] : [])], { json: true, allowFail: true })?.result;
      if (!r) {
        console.error(en ? `Could not read items of ${b} (treated as creatable; use your judgment)` : `查 ${b} 失败（按能建处理，请自己留意）`);
        break;
      }
      for (const it of r.items || []) {
        const meta = idx[String(it.number)] || {};
        const rawTitle = String(it.title || '');
        const enrichedTitle = meta.code && !rawTitle.includes(meta.code) ? `${rawTitle} ${meta.code}` : rawTitle;
        allItems.push({
          ...it,
          title: enrichedTitle,
          bot: b,
          who: meta.who || meta.recipient || '',
          type: meta.type || '',
        });
      }
      cursor = r.nextCursor;
      if (!cursor) break;
    }
  }

  const res = evaluateDuplicateItems({ bot, title, items: allItems, force, who });
  if (res.otherBotHits.length) {
    console.log(
      en
        ? 'Note: other Bot(s) also have open items for the same code (ignore if different workspace; otherwise verify no duplicate):'
        : '提示：其他 Bot 亦有同编号未关卡（如属不同仓可忽略，如属同仓请核对勿重开）：'
    );
    for (const h of res.otherBotHits) console.log(`  #${h.number}  ${h.bot}  [${h.status}]  ${h.title}`);
  }
  if (!res.sameBotHits.length) {
    console.log(en ? 'OK to create' : '可以建');
    process.exit(0);
  }
  const hitCodes = [...new Set(res.sameBotHits.flatMap((h) => h.shared))];
  console.log(
    en
      ? `Open items already exist in the same Bot and bucket (${res.bucket}) for ${hitCodes.join(', ')}:`
      : `已有同 Bot 同桶（${res.bucket}）同编号（${hitCodes.join('、')}）的未关卡片：`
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

if (isMainModule(import.meta.url)) main();
