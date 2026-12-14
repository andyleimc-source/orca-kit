#!/usr/bin/env node
// 给已创建的两个 Bot 写 SOUL、初始记忆和巡检细则。可重复跑：
// - SOUL.md 里没有 orca-bot-kit 标记（Orca 默认生成的那份）才写入，旧的备份为 SOUL.md.bak；有标记说明装过，不覆盖用户改动。
// - MEMORY.md 没有 orca-bot-kit 字样才追加初始两行。
// - memory/ 下的巡检细则不存在才复制。
// 用法：node seed-bots.mjs [--dry-run]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOTS_DIR, DRY, KIT, botNames, fill, langOf, loadConfig } from './lib.mjs';

const cfg = loadConfig();
const lang = langOf(cfg);
const en = lang === 'en';
const { work, ops } = botNames(cfg);
const MARK = '<!-- orca-bot-kit -->';
const plan = en
  ? {
      [work]: { soul: 'en/work-chief.md', playbooks: [{ src: 'en/deadline-playbook.md', dst: 'deadline-playbook.md' }] },
      [ops]: { soul: 'en/ops-guard.md', playbooks: [{ src: 'en/alert-rules.md', dst: 'alert-rules.md' }] },
    }
  : {
      [work]: { soul: '工作执行官.md', playbooks: [{ src: 'deadline-playbook.md', dst: 'deadline-playbook.md' }] },
      [ops]: { soul: '运维管家.md', playbooks: [{ src: 'alert-rules.md', dst: 'alert-rules.md' }] },
    };
const seedFile = en ? 'templates/memory-seed.en.md' : 'templates/memory-seed.md';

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
  if (DRY) return console.log(`[dry-run] ${en ? 'write' : '写'} ${path}`);
  writeFileSync(path, text);
}

let missing = 0;
for (const [name, p] of Object.entries(plan)) {
  const dir = findBotDir(name);
  if (!dir) {
    console.log(
      en
        ? `✗ Bot "${name}" not found (no bot.json with name "${name}" under ${BOTS_DIR}); create it in Orca first`
        : `✗ 没找到 Bot「${name}」（${BOTS_DIR} 下没有 name 为它的 bot.json），先在 Orca 里创建`
    );
    missing++;
    continue;
  }
  const soulPath = join(dir, 'SOUL.md');
  const cur = existsSync(soulPath) ? readFileSync(soulPath, 'utf8') : '';
  if (cur.includes(MARK)) {
    console.log(en ? `· ${name}: SOUL already managed by orca-kit, keeping (preserving your edits)` : `· ${name}：SOUL 已是本工具写的，保留（含你的改动）`);
  } else {
    if (cur && !DRY) writeFileSync(soulPath + '.bak', cur);
    write(soulPath, fill(readFileSync(join(KIT, 'templates/soul', p.soul), 'utf8'), cfg).trimEnd() + `\n\n${MARK}\n`);
    console.log(en ? `✓ ${name}: wrote SOUL (original backed up to SOUL.md.bak)` : `✓ ${name}：已写 SOUL（Orca 默认的只读版备份为 SOUL.md.bak）`);
  }

  const memPath = join(dir, 'MEMORY.md');
  const mem = existsSync(memPath) ? readFileSync(memPath, 'utf8') : '';
  if (!mem.includes('orca-bot-kit')) {
    const seed = fill(readFileSync(join(KIT, seedFile), 'utf8'), cfg);
    const lines = seed.split('\n').filter((l) => l.startsWith('- '));
    const body = mem.trim() ? mem.trimEnd() + '\n' + lines.join('\n') + '\n' : seed;
    write(memPath, body);
    console.log(en ? `✓ ${name}: seeded initial memory` : `✓ ${name}：已写初始记忆`);
  }

  const memDir = join(dir, 'memory');
  if (!DRY) mkdirSync(memDir, { recursive: true });
  for (const pb of p.playbooks) {
    const dst = join(memDir, pb.dst);
    if (!existsSync(dst)) {
      write(dst, fill(readFileSync(join(KIT, 'templates/playbooks', pb.src), 'utf8'), cfg));
      console.log(en ? `✓ ${name}: placed memory/${pb.dst}` : `✓ ${name}：已放 memory/${pb.dst}`);
    }
  }
}
process.exit(missing ? 1 : 0);
