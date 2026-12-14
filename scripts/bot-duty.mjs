#!/usr/bin/env node
// bot-duty：管 Bot 的值班（支持中文「值班· / 值班对账· / ## 值班说明」与英文「Duty · / Duty Sync · / ## Duty」）。
//   list                          列出 Bot 和所有值班/对账任务
//   scan [目录]                   扫工作仓库里所有值班说明，输出 JSON（对账时用）
//   sync [Bot名|all]              立刻跑一次值班对账
//   tell [--from <Bot名>] <Bot名> <话>   一分钟后在该 Bot 的主对话里转达一句话
// 全局：--dry-run 只打印要执行的 orca 写命令
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DRY, isoLocal, langOf, listAutomations, listBots, loadConfig, orca } from './lib.mjs';

const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
const cmd = args.shift() || 'list';
const cfg = loadConfig({ required: false });
const en = langOf(cfg) === 'en';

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
    if (!/^#{2,3}\s*(?:值班说明|Duty(?:\s+Schedule|\s+Spec)?)\s*$/i.test(lines[i])) continue;
    const fields = {};
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      const m = lines[j].match(/^\s*[-*]\s*([^：:]+)[：:]\s*(.*)$/);
      if (m) {
        const k = m[1].trim();
        const sepChar = /^[\x00-\x7F]+$/.test(k) ? '; ' : '；';
        fields[k] = fields[k] ? `${fields[k]}${sepChar}${m[2].trim()}` : m[2].trim();
      }
    }
    sections.push(fields);
  }
  return sections;
}

switch (cmd) {
  case 'list': {
    for (const b of listBots()) {
      console.log(en ? `Bot: ${b.name}${b.paused ? ' (paused)' : ''}` : `Bot：${b.name}${b.paused ? '（已暂停）' : ''}`);
    }
    console.log('');
    for (const a of listAutomations()) {
      if (/^(值班·|值班对账·|Duty · |Duty Sync · )/.test(a.name)) {
        const off = a.enabled === false ? (en ? 'disabled' : '停用') : '';
        console.log(`${a.name}  ${off}`.trim());
      }
    }
    break;
  }
  case 'scan': {
    const c = cfg || loadConfig();
    const root = args[0] || c.workRoot;
    if (!existsSync(root)) {
      console.error(en ? `Directory not found: ${root}` : `目录不存在：${root}`);
      process.exit(2);
    }
    const found = [];
    for (const f of walk(root)) {
      const text = readFileSync(f, 'utf8');
      if (!/值班说明|Duty/i.test(text)) continue;
      for (const fields of parseDuty(text)) {
        const rel = relative(root, f);
        const project = rel.includes(sep) ? rel.split(sep).slice(0, -1).join('/') : en ? '(root)' : '(根目录)';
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
      const m = a.name.match(/^(?:值班对账·|Duty Sync · )(.+)$/);
      if (!m || (target !== 'all' && target !== m[1])) continue;
      orca(['automations', 'run', a.id], { write: true });
      console.log(en ? `Triggered duty sync: ${m[1]} (check its chat for results)` : `已触发对账：${m[1]}（结果看它的对话）`);
      n++;
    }
    if (!n) {
      console.error(en ? `No duty-sync automation found for "${target}"` : `没找到「值班对账·${target}」`);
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
      console.error(en ? 'Usage: bot-duty tell [--from <Bot>] <Bot> <message>' : '用法：bot-duty tell [--from <Bot名>] <Bot名> <话>');
      process.exit(2);
    }
    const by = isoLocal(new Date(Date.now() + 60_000));
    const tag = `${by.slice(11, 16).replace(':', '')}-${Math.random().toString(36).slice(2, 6)}`;
    const name = en ? `Relay · ${tag}` : `转达·${tag}`;
    const say = en
      ? from
        ? `Reply from "${from}": ${msg}`
        : `The owner asked me to relay from another chat: ${msg}`
      : from
        ? `「${from}」转来回音：${msg}`
        : `主人在别的会话里让我转达：${msg}`;
    const prompt = en
      ? `${say} (Share this with the owner in chat; if it assigns a task, pick it up according to your SOUL.)`
      : `${say}（在对话里把这句话告诉主人；如果这句话是交代任务，就照你的 SOUL 接手处理）`;
    orca(
      ['automations', 'create', '--name', name, '--bot', bot, '--once', '--by', by, '--runs-in', 'chat', '--prompt', prompt],
      { write: true }
    );
    console.log(en ? `Scheduled for ${by} in "${bot}" Home chat` : `已排好：${by} 在「${bot}」的主对话里转达`);
    break;
  }
  default:
    console.log('bot-duty list | scan [dir] | sync [Bot|all] | tell [--from <Bot>] <Bot> <message>  [--dry-run]');
    process.exit(1);
}
if (DRY) console.error('(dry-run)');
