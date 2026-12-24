#!/usr/bin/env node
// 按 templates/automations.json（或 automations.en.json）建常驻定时任务。按名字识别，已有的默认不动（保护用户改动）。
// 用法：node install-automations.mjs [--update | --migrate] [--only <Bot名>] [--dry-run]
//   --update   已有的同名任务也整条按模板改回（节拍、指令、闸门、对话方式）
//   --migrate  升级用：只对已有的模板任务补升级字段，不碰节拍和你改过的指令——
//              缺的闸门（工作日、对账、有新改动才放行）接在原 precheck 后面；复用主对话的改成每次新开；
//              指令里旧的 memory/ 手册和提醒记录路径改成 playbooks/、state/。同时照常新建缺的任务。
//              先加 --dry-run 看会改什么。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRY, KIT, argv, fill, isMainModule, langOf, listAutomations, listBots, loadConfig, nodeCmd, orca } from './lib.mjs';

// 仅在直接作为 CLI 运行时才读取 config.json 并执行，方便单测直接 import buildScheduleArgs。
export function buildScheduleArgs(a, prompt, { timezone, pre } = {}) {
  const c = ['--trigger', a.cron, '--prompt', prompt, '--runs-in', a.runsIn];
  if (timezone) c.push('--timezone', timezone);
  if (pre) c.push('--precheck', pre);
  if (a.precheckTimeout) c.push('--precheck-timeout', String(a.precheckTimeout));
  if (a.model) c.push('--model', String(a.model));
  if (a.effort) c.push('--effort', String(a.effort));
  return c;
}

// 闸门名字 -> { 命令, 在已有 precheck 里认这个标记 }
function gateOf(spec, a, cfg) {
  if (spec === 'workday') return { cmd: nodeCmd(cfg, 'workday.mjs'), mark: 'workday.mjs' };
  if (spec === 'reconcile') return { cmd: nodeCmd(cfg, 'gates.mjs', 'reconcile', `"${a.bot}"`), mark: 'gates.mjs" reconcile' };
  if (spec === 'patrol') return { cmd: nodeCmd(cfg, 'patrol.mjs'), mark: 'patrol.mjs' };
  if (spec.startsWith('changed:')) return { cmd: nodeCmd(cfg, 'gates.mjs', 'changed', '--key', spec.slice(8)), mark: `--key ${spec.slice(8)}` };
  if (spec.startsWith('decay:')) {
    const key = spec.slice(6);
    return { cmd: nodeCmd(cfg, 'decay-guard.mjs', 'gate', key, '--watch', `"${cfg.workRoot}"`), mark: `decay-guard.mjs" gate ${key}` };
  }
  throw new Error(`unknown precheck ${spec}`);
}
const gatesOf = (a, cfg) => (Array.isArray(a.precheck) ? a.precheck : a.precheck && a.precheck !== 'none' ? [a.precheck] : []).map((s) => gateOf(s, a, cfg));

// 旧版把手册放 memory/（每次醒来都被整段塞进对话），新版放 playbooks/，提醒记录放 state/
const rewritePaths = (p) => p.replace(/memory\/deadline-playbook\.md/g, 'playbooks/deadline-playbook.md').replace(/memory\/alert-rules\.md/g, 'playbooks/alert-rules.md').replace(/memory\/reminded-/g, 'state/reminded-');

if (isMainModule(import.meta.url)) {
const cfg = loadConfig();
const en = langOf(cfg) === 'en';
const update = argv.includes('--update');
const migrate = argv.includes('--migrate');
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 ? argv[onlyIdx + 1] : null;

const tplFile = en ? 'templates/automations.en.json' : 'templates/automations.json';
const tpl = JSON.parse(readFileSync(join(KIT, tplFile), 'utf8')).automations;
const existing = new Map(listAutomations().map((a) => [a.name, a]));
const bots = new Set(listBots().map((b) => b.name));
const botOf = (a) => a.bot;

let created = 0, updated = 0, migrated = 0, skipped = 0, failed = 0;
for (const a of tpl) {
  if (only && a.bot !== only) continue;
  if (!bots.has(a.bot) && !DRY) {
    console.log(en ? `✗ ${a.name}: Bot "${a.bot}" does not exist yet, skipped` : `✗ ${a.name}：Bot「${a.bot}」还不存在，跳过`);
    failed++;
    continue;
  }
  const gates = gatesOf(a, cfg);
  const pre = gates.map((g) => g.cmd).join(' && ');
  const prompt = fill(a.prompt, cfg);
  const common = buildScheduleArgs(a, prompt, { timezone: cfg.timezone, pre });

  const cur = existing.get(a.name);
  if (!cur) {
    orca(['automations', 'create', '--name', a.name, '--bot', a.bot, '--results-to', 'chat', ...common], { write: true });
    console.log(`${DRY ? (en ? 'Would create' : '将新建') : en ? '✓ Created' : '✓ 新建'} ${a.name}`);
    created++;
  } else if (update) {
    orca(['automations', 'edit', cur.id, ...common], { write: true });
    console.log(`${DRY ? (en ? 'Would update' : '将更新') : en ? '✓ Updated' : '✓ 按模板更新'} ${a.name}`);
    updated++;
  } else if (migrate) {
    const edits = [];
    const notes = [];
    const curPre = cur.precheck?.command || '';
    const missing = gates.filter((g) => !curPre.includes(g.mark));
    if (missing.length) {
      edits.push('--precheck', [curPre, ...missing.map((g) => g.cmd)].filter(Boolean).join(' && '));
      if (a.precheckTimeout) edits.push('--precheck-timeout', String(a.precheckTimeout));
      notes.push(en ? `add gate (${missing.map((g) => g.mark.replace(/"/g, '')).join(', ')})` : `补闸门（${missing.map((g) => g.mark.replace(/"/g, '')).join('、')}）`);
    }
    if (botOf(cur)?.runsIn === 'chat' && a.runsIn === 'new') {
      edits.push('--runs-in', 'new');
      notes.push(en ? 'chat -> new chat each run' : '复用主对话 → 每次新开对话');
    }
    const newPrompt = rewritePaths(cur.prompt || '');
    if (newPrompt !== (cur.prompt || '')) {
      edits.push('--prompt', newPrompt);
      notes.push(en ? 'prompt paths memory/ -> playbooks/, state/' : '指令里的手册路径改到 playbooks/、state/');
    }
    if (edits.length) {
      const r = orca(['automations', 'edit', cur.id, ...edits], { write: true, allowFail: true });
      if (r === null) {
        console.log(en ? `✗ ${a.name}: edit failed (nothing changed for this task)` : `✗ ${a.name}：修改失败（这条没动）`);
        failed++;
        continue;
      }
      console.log(`${DRY ? (en ? 'Would migrate' : '将升级') : en ? '✓ Migrated' : '✓ 已升级'} ${a.name}: ${notes.join('; ')}`);
      migrated++;
    } else skipped++;
  } else {
    skipped++;
  }
}
console.log(
  en
    ? `Created ${created}, updated ${updated}, migrated ${migrated}, kept existing ${skipped}${failed ? `, failed ${failed}` : ''}`
    : `新建 ${created}，更新 ${updated}，升级 ${migrated}，已存在保留 ${skipped}${failed ? `，失败 ${failed}` : ''}`
);
process.exit(failed ? 1 : 0);
}
