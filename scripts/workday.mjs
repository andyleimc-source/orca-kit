#!/usr/bin/env node
// 定时任务的工作日闸门（precheck）：退出码 0 = 今天跑，1 = 跳过。
// 按 ~/.orca-kit/config.json 的 workdayMode：cn = 中国法定工作日（含调休），weekday = 周一到周五。
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib.mjs';

const cfg = loadConfig({ required: false }) || { workdayMode: 'cn' };
if (cfg.workdayMode === 'cn') {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'is-cn-workday.mjs');
  const r = spawnSync(process.execPath, [script, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
const day = new Intl.DateTimeFormat('en-US', { timeZone: cfg.timezone || undefined, weekday: 'short' }).format(new Date());
const work = !['Sat', 'Sun'].includes(day);
console.log(work ? `run: ${day}` : `skip: ${day}`);
process.exit(work ? 0 : 1);
