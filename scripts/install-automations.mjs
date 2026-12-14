#!/usr/bin/env node
// 按 templates/automations.json（或 automations.en.json）建常驻定时任务。按名字识别，已有的默认不动（保护用户改动）。
// 用法：node install-automations.mjs [--update] [--only <Bot名>] [--dry-run]
//   --update  已有的同名任务也按模板改回（节拍、指令、闸门）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRY, KIT, argv, fill, langOf, listAutomations, listBots, loadConfig, orca } from './lib.mjs';

const cfg = loadConfig();
const en = langOf(cfg) === 'en';
const update = argv.includes('--update');
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 ? argv[onlyIdx + 1] : null;

const tplFile = en ? 'templates/automations.en.json' : 'templates/automations.json';
const tpl = JSON.parse(readFileSync(join(KIT, tplFile), 'utf8')).automations;
const existing = new Map(listAutomations().map((a) => [a.name, a]));
const bots = new Set(listBots().map((b) => b.name));
const quote = (p) => `"${p}"`;
const workdayCmd = `${quote(cfg.node || process.execPath)} ${quote(join(cfg.kit || KIT, 'scripts', 'workday.mjs'))}`;

let created = 0, updated = 0, skipped = 0, failed = 0;
for (const a of tpl) {
  if (only && a.bot !== only) continue;
  if (!bots.has(a.bot) && !DRY) {
    console.log(en ? `✗ ${a.name}: Bot "${a.bot}" does not exist yet, skipped` : `✗ ${a.name}：Bot「${a.bot}」还不存在，跳过`);
    failed++;
    continue;
  }
  const prompt = fill(a.prompt, cfg);
  const common = ['--trigger', a.cron, '--prompt', prompt, '--runs-in', a.runsIn];
  if (cfg.timezone) common.push('--timezone', cfg.timezone);
  if (a.precheck === 'workday') common.push('--precheck', workdayCmd);

  const cur = existing.get(a.name);
  if (!cur) {
    orca(['automations', 'create', '--name', a.name, '--bot', a.bot, '--results-to', 'chat', ...common], { write: true });
    console.log(`${DRY ? (en ? 'Would create' : '将新建') : en ? '✓ Created' : '✓ 新建'} ${a.name}`);
    created++;
  } else if (update) {
    orca(['automations', 'edit', cur.id, ...common], { write: true });
    console.log(`${DRY ? (en ? 'Would update' : '将更新') : en ? '✓ Updated' : '✓ 按模板更新'} ${a.name}`);
    updated++;
  } else {
    skipped++;
  }
}
console.log(
  en
    ? `Created ${created}, updated ${updated}, kept existing ${skipped}${failed ? `, failed ${failed}` : ''}`
    : `新建 ${created}，更新 ${updated}，已存在保留 ${skipped}${failed ? `，失败 ${failed}` : ''}`
);
process.exit(failed ? 1 : 0);
