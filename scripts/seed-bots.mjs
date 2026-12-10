#!/usr/bin/env node
// 给已创建的两个 Bot 写 SOUL、初始记忆和巡检细则。可重复跑：
// - SOUL.md 里没有 orca-bot-kit 标记（Orca 默认生成的那份）才写入，旧的备份为 SOUL.md.bak；有标记说明装过，不覆盖用户改动。
// - MEMORY.md 没有 orca-bot-kit 字样才追加初始两行。
// - memory/ 下的巡检细则不存在才复制。
// 用法：node seed-bots.mjs [--dry-run]
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOTS_DIR, DRY, KIT, OPS_BOT, WORK_BOT, fill, loadConfig } from './lib.mjs';

const cfg = loadConfig();
const MARK = '<!-- orca-bot-kit -->';
const plan = {
  [WORK_BOT]: { soul: '工作执行官.md', playbooks: ['deadline-playbook.md'] },
  [OPS_BOT]: { soul: '运维管家.md', playbooks: ['alert-rules.md'] },
};

function findBotDir(name) {
  if (!existsSync(BOTS_DIR)) return null;
  for (const d of readdirSync(BOTS_DIR)) {
    const f = join(BOTS_DIR, d, 'bot.json');
    if (existsSync(f)) {
      try {
        if (JSON.parse(readFileSync(f, 'utf8')).name === name) return join(BOTS_DIR, d);
      } catch {}
    }
  }
  return null;
}

function write(path, text) {
  if (DRY) return console.log(`[dry-run] 写 ${path}`);
  writeFileSync(path, text);
}

let missing = 0;
for (const [name, p] of Object.entries(plan)) {
  const dir = findBotDir(name);
  if (!dir) {
    console.log(`✗ 没找到 Bot「${name}」（${BOTS_DIR} 下没有 name 为它的 bot.json），先在 Orca 里创建`);
    missing++;
    continue;
  }
  const soulPath = join(dir, 'SOUL.md');
  const cur = existsSync(soulPath) ? readFileSync(soulPath, 'utf8') : '';
  if (cur.includes(MARK)) {
    console.log(`· ${name}：SOUL 已是本工具写的，保留（含你的改动）`);
  } else {
    if (cur && !DRY) writeFileSync(soulPath + '.bak', cur);
    write(soulPath, fill(readFileSync(join(KIT, 'templates/soul', p.soul), 'utf8'), cfg).trimEnd() + `\n\n${MARK}\n`);
    console.log(`✓ ${name}：已写 SOUL（Orca 默认的只读版备份为 SOUL.md.bak）`);
  }

  const memPath = join(dir, 'MEMORY.md');
  const mem = existsSync(memPath) ? readFileSync(memPath, 'utf8') : '';
  if (!mem.includes('orca-bot-kit')) {
    const seed = fill(readFileSync(join(KIT, 'templates/memory-seed.md'), 'utf8'), cfg);
    const lines = seed.split('\n').filter((l) => l.startsWith('- '));
    const body = mem.trim() ? mem.trimEnd() + '\n' + lines.join('\n') + '\n' : seed;
    write(memPath, body);
    console.log(`✓ ${name}：已写初始记忆`);
  }

  const memDir = join(dir, 'memory');
  if (!DRY) mkdirSync(memDir, { recursive: true });
  for (const pb of p.playbooks) {
    const dst = join(memDir, pb);
    if (!existsSync(dst)) {
      write(dst, fill(readFileSync(join(KIT, 'templates/playbooks', pb), 'utf8'), cfg));
      console.log(`✓ ${name}：已放 memory/${pb}`);
    }
  }
}
process.exit(missing ? 1 : 0);
