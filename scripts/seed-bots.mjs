#!/usr/bin/env node
// 给已创建的两个 Bot 写 SOUL、初始记忆和巡检细则。可重复跑：
// - SOUL.md 里没有 orca-bot-kit 标记（Orca 默认生成的那份）才写入，旧的备份为 SOUL.md.bak；有标记说明装过，不覆盖用户改动。
// - MEMORY.md 没有 orca-bot-kit 字样才追加初始两行。
// - memory/ 下的巡检细则不存在才复制。
// - 升级（0.4.0 起）：SOUL 里由 <!-- orca-kit:pointers --> 包起来的几行指针会更新为新版（块外的内容一个字不动）；
//   巡检手册放 Bot 文件夹的 playbooks/（任务指令点名才读，不再每次醒来整段注入），提醒记录等去重基线放 state/，
//   旧版放在 memory/ 下的手册和 reminded-*.md 会被搬过去（不覆盖已有的，内容原样保留）。MEMORY.md 只追加一行升级说明，不改旧行。
// 用法：node seed-bots.mjs [--dry-run]
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOTS_DIR, DRY, KIT, botNames, findBotDir, fill, langOf, loadConfig, today } from './lib.mjs';

const cfg = loadConfig();
const lang = langOf(cfg);
const en = lang === 'en';
const { work, ops } = botNames(cfg);
const MARK = '<!-- orca-bot-kit -->';
const COMMON = en
  ? [{ src: 'en/action-cards.md', dst: 'action-cards.md' }]
  : [{ src: 'action-cards.md', dst: 'action-cards.md' }];
const plan = en
  ? {
      [work]: { soul: 'en/work-chief.md', playbooks: [{ src: 'en/deadline-playbook.md', dst: 'deadline-playbook.md' }, ...COMMON] },
      [ops]: { soul: 'en/ops-guard.md', playbooks: [{ src: 'en/alert-rules.md', dst: 'alert-rules.md' }, ...COMMON] },
    }
  : {
      [work]: { soul: '工作执行官.md', playbooks: [{ src: 'deadline-playbook.md', dst: 'deadline-playbook.md' }, ...COMMON] },
      [ops]: { soul: '运维管家.md', playbooks: [{ src: 'alert-rules.md', dst: 'alert-rules.md' }, ...COMMON] },
    };
const BLOCK = /<!-- orca-kit:pointers[^>]*-->[\s\S]*?<!-- \/orca-kit:pointers -->/;
const seedFile = en ? 'templates/memory-seed.en.md' : 'templates/memory-seed.md';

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
    // 已装过：只更新指针块，块外是主人的，不动
    const tpl = fill(readFileSync(join(KIT, 'templates/soul', p.soul), 'utf8'), cfg);
    const fresh = tpl.match(BLOCK)?.[0];
    if (!fresh) {
      console.log(en ? `· ${name}: SOUL already managed, keeping` : `· ${name}：SOUL 已是本工具写的，保留`);
    } else if (cur.includes(fresh)) {
      console.log(en ? `· ${name}: SOUL pointers already current` : `· ${name}：SOUL 指针已是最新`);
    } else {
      let next;
      if (BLOCK.test(cur)) next = cur.replace(BLOCK, () => fresh);
      else if (/^## Never/m.test(cur)) next = cur.replace(/^## Never/m, () => fresh + '\n\n## Never');
      else next = cur.replace(MARK, () => fresh + '\n\n' + MARK);
      if (!DRY) writeFileSync(soulPath + '.bak', cur);
      write(soulPath, next);
      console.log(en ? `✓ ${name}: updated the pointer block in SOUL (your own text untouched; backup SOUL.md.bak)` : `✓ ${name}：已更新 SOUL 里的指针块（你自己写的内容没动，备份为 SOUL.md.bak）`);
    }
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
  const pbDir = join(dir, 'playbooks');
  if (!DRY) {
    mkdirSync(memDir, { recursive: true });
    for (const d of ['playbooks', 'state', 'retired']) mkdirSync(join(dir, d), { recursive: true });
  }
  // 旧版把手册放在 memory/（每次醒来都被整段塞进对话）：搬到 playbooks/，不覆盖已有的
  for (const pb of p.playbooks) {
    const old = join(memDir, pb.dst);
    const dst = join(pbDir, pb.dst);
    if (existsSync(old) && !existsSync(dst)) {
      if (!DRY) renameSync(old, dst);
      console.log(en ? `✓ ${name}: moved memory/${pb.dst} -> playbooks/${pb.dst}` : `✓ ${name}：memory/${pb.dst} 搬到 playbooks/${pb.dst}`);
    }
  }
  // 提醒记录这类去重基线放 state/
  if (existsSync(memDir)) {
    for (const f of readdirSync(memDir)) {
      if (/^reminded-.*\.md$/.test(f) && !existsSync(join(dir, 'state', f))) {
        if (!DRY) renameSync(join(memDir, f), join(dir, 'state', f));
        console.log(en ? `✓ ${name}: moved memory/${f} -> state/${f}` : `✓ ${name}：memory/${f} 搬到 state/${f}`);
      }
    }
  }
  for (const pb of p.playbooks) {
    const dst = join(pbDir, pb.dst);
    if (!existsSync(dst)) {
      write(dst, fill(readFileSync(join(KIT, 'templates/playbooks', pb.src), 'utf8'), cfg));
      console.log(en ? `✓ ${name}: placed playbooks/${pb.dst}` : `✓ ${name}：已放 playbooks/${pb.dst}`);
    }
  }

  // MEMORY.md 只追加一行升级说明（旧行手删会被 Orca 放回，所以不改旧行）
  const mem2 = existsSync(memPath) ? readFileSync(memPath, 'utf8') : '';
  if (mem2.includes('orca-bot-kit') && mem.includes('orca-bot-kit') && !/orca-(bot-)?kit 0\.4/.test(mem2)) {
    const line = en
      ? `- ${today(cfg.timezone)} Upgrade (orca-kit 0.4): playbooks moved to playbooks/, dedup baselines (reminded-*.md) to state/; old memory/ paths in older lines are void. See ${cfg.kit || KIT}/docs/dispatch.md for dispatch rules.`
      : `- ${today(cfg.timezone)} 升级（orca-kit 0.4）：巡检手册改放 playbooks/，提醒记录（reminded-*.md）改放 state/，旧行里写 memory/ 的路径作废；派活规矩见 ${cfg.kit || KIT}/docs/dispatch.md。`;
    write(memPath, mem2.trimEnd() + '\n' + line + '\n');
    console.log(en ? `✓ ${name}: appended an upgrade note to MEMORY.md` : `✓ ${name}：MEMORY.md 追加一行升级说明`);
  }
}
process.exit(missing ? 1 : 0);
