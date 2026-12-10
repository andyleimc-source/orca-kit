#!/usr/bin/env node
// bot-duty：管 Bot 的值班。
//   list                          列出 Bot 和所有「值班·」「值班对账·」任务
//   scan [目录]                   扫工作仓库里所有「## 值班说明」，输出 JSON（对账时用）
//   sync [Bot名|all]              立刻跑一次值班对账
//   tell [--from <Bot名>] <Bot名> <话>   一分钟后在该 Bot 的主对话里转达一句话
// 全局：--dry-run 只打印要执行的 orca 写命令
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DRY, isoLocal, listAutomations, listBots, loadConfig, orca } from './lib.mjs';

const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
const cmd = args.shift() || 'list';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'archive', '.archive', 'dist', 'build', '.venv', '.next']);

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(p, out);
    } else if (e.isFile() && e.name.endsWith('.md') && statSync(p).size < 2_000_000) out.push(p);
  }
  return out;
}

function parseDuty(text) {
  const lines = text.split(/\r?\n/);
  const sections = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^#{2,3}\s*值班说明\s*$/.test(lines[i])) continue;
    const fields = {};
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      const m = lines[j].match(/^\s*[-*]\s*([^：:]+)[：:]\s*(.*)$/);
      if (m) {
        const k = m[1].trim();
        fields[k] = fields[k] ? `${fields[k]}；${m[2].trim()}` : m[2].trim();
      }
    }
    sections.push(fields);
  }
  return sections;
}

switch (cmd) {
  case 'list': {
    for (const b of listBots()) console.log(`Bot：${b.name}${b.paused ? '（已暂停）' : ''}`);
    console.log('');
    for (const a of listAutomations()) {
      if (/^(值班·|值班对账·)/.test(a.name)) console.log(`${a.name}  ${a.enabled === false ? '停用' : ''}`.trim());
    }
    break;
  }
  case 'scan': {
    const cfg = loadConfig();
    const root = args[0] || cfg.workRoot;
    if (!existsSync(root)) {
      console.error(`目录不存在：${root}`);
      process.exit(2);
    }
    const found = [];
    for (const f of walk(root)) {
      const text = readFileSync(f, 'utf8');
      if (!text.includes('值班说明')) continue;
      for (const fields of parseDuty(text)) {
        const rel = relative(root, f);
        const project = rel.includes(sep) ? rel.split(sep).slice(0, -1).join('/') : '(根目录)';
        found.push({ project, file: f, ...fields });
      }
    }
    console.log(JSON.stringify(found, null, 2));
    break;
  }
  case 'sync': {
    const target = args[0] || 'all';
    let n = 0;
    for (const a of listAutomations()) {
      const m = a.name.match(/^值班对账·(.+)$/);
      if (!m || (target !== 'all' && target !== m[1])) continue;
      orca(['automations', 'run', a.id], { write: true });
      console.log(`已触发对账：${m[1]}（结果看它的对话）`);
      n++;
    }
    if (!n) {
      console.error(`没找到「值班对账·${target}」`);
      process.exit(1);
    }
    break;
  }
  case 'tell': {
    let from = '';
    if (args[0] === '--from') {
      from = args[1];
      args.splice(0, 2);
    }
    const bot = args.shift();
    const msg = args.join(' ');
    if (!bot || !msg) {
      console.error('用法：bot-duty tell [--from <Bot名>] <Bot名> <话>');
      process.exit(2);
    }
    const say = from ? `「${from}」转来回音：${msg}` : `主人在别的会话里让我转达：${msg}`;
    const by = isoLocal(new Date(Date.now() + 60_000));
    const tag = `${by.slice(11, 16).replace(':', '')}-${Math.random().toString(36).slice(2, 6)}`;
    orca(
      ['automations', 'create', '--name', `转达·${tag}`, '--bot', bot, '--once', '--by', by, '--runs-in', 'chat',
        '--prompt', `${say}（在对话里把这句话告诉主人；如果这句话是交代任务，就照你的 SOUL 接手处理）`],
      { write: true }
    );
    console.log(`已排好：${by} 在「${bot}」的主对话里转达`);
    break;
  }
  default:
    console.log('bot-duty list | scan [目录] | sync [Bot名|all] | tell [--from <Bot名>] <Bot名> <话>  [--dry-run]');
    process.exit(1);
}
if (DRY) console.error('(dry-run)');
