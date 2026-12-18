#!/usr/bin/env node
// patrol：运维管家的「守护巡逻」任务的闸门脚本。零 token，每 10 分钟由 Orca 当 precheck 跑一遍：
//   1 worker-guard：干活会话超时提醒、叫停、并发超限转告
//   2 home-rollover：凌晨有机会就把太久没换的主对话换新
//   3 collab-audit --gate：有「新的」急项才退出 0（叫醒运维管家处理），没有就退出 1（不叫醒，不花 token）
// 这个脚本自己把事做完，所以大多数时候任务都显示「跳过」，这是正常的。
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateLog, orca } from './lib.mjs';
import { guardRound } from './workers.mjs';
import { rolloverRound } from './home-rollover.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const dry = process.argv.includes('--dry-run');
if (!orca(['status'], { json: true, allowFail: true })) {
  gateLog('patrol', 'error', 'orca unreachable (not running, or not found from this environment)');
  process.exit(1);
}
try {
  const g = guardRound({ dry });
  for (const l of g.actions) console.log(`${dry ? '[dry-run] ' : ''}${l}`);
  for (const l of rolloverRound(dry)) if (!l.startsWith('skip')) console.log(`${dry ? '[dry-run] ' : ''}${l}`);
} catch (e) {
  gateLog('patrol', 'error', String(e.message).slice(0, 120));
}
// 预演时不记「已通知」，只看有没有急项
const a = spawnSync(process.execPath, [join(HERE, 'collab-audit.mjs'), ...(dry ? ['--all', '--urgent'] : ['--gate'])], { stdio: 'inherit' });
if (dry) process.exit(0);
process.exit(a.status === 0 ? 0 : 1);
