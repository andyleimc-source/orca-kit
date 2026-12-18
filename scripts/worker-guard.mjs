#!/usr/bin/env node
// worker-guard：Bot 派出去的干活会话超时就提醒、再超就叫停，同时在跑太多就转告各 Bot 别再加派。零 token。
// AI 自觉「跑满 40 分钟就停」靠不住：长会话每次调用都要把全部历史重发一遍，一个会话能烧掉几千万 token。
//   默认 45 分钟提醒收尾（只提醒一次）、90 分钟叫停并转告派它的 Bot、全机合计超过 4 个就转告。
//   可在 ~/.orca-kit/config.json 里加 "guard": {"softMin":45,"hardMin":90,"maxParallel":4} 调整。
// 用法：node scripts/worker-guard.mjs [--dry-run]
// 平时不用手动跑：运维管家的「守护巡逻」任务每 10 分钟用它当闸门跑一遍（见 docs/dispatch.md）。
// 动作记在 ~/.orca-kit/state/gates.log，状态在 state/worker-guard.json。
import { guardRound } from './workers.mjs';

const dry = process.argv.includes('--dry-run') || process.argv.includes('--dry');
const r = guardRound({ dry });
console.log(`live workers: ${r.live}` + (Object.keys(r.perBot).length ? ' (' + Object.entries(r.perBot).map(([b, n]) => `${b} ${n}`).join(', ') + ')' : ''));
for (const l of r.actions) console.log(dry ? `[dry-run] ${l}` : l);
