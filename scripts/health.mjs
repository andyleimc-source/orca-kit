#!/usr/bin/env node
// 本机健康快照（只读）：硬盘、内存、占资源最多的进程、常见可重建缓存的大小。运维管家每周跑一次。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { freemem, homedir, platform, totalmem, uptime } from 'node:os';
import { join } from 'node:path';
import { KIT, STATE_DIR, langOf, loadConfig } from './lib.mjs';

const en = langOf(loadConfig({ required: false })) === 'en';
const run = (cmd, args, shell = false) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell, timeout: 60_000 });
  return r.status === 0 ? r.stdout.trim() : '';
};
const gb = (b) => (b / 1024 ** 3).toFixed(1) + 'G';
const os = platform();
const home = homedir();

console.log(en ? `== System: ${os}, uptime ${(uptime() / 86400).toFixed(1)}d` : `== 系统：${os}，已开机 ${(uptime() / 86400).toFixed(1)} 天`);
console.log(
  en
    ? `== Memory: total ${gb(totalmem())}, free ${gb(freemem())} (low free RAM on macOS is normal; watch swap and lag)`
    : `== 内存：总 ${gb(totalmem())}，空闲 ${gb(freemem())}（macOS 的空闲偏低属正常，看是否卡顿和 swap）`
);
if (os === 'darwin') console.log(run('sysctl', ['vm.swapusage']));

console.log(en ? '== Disk' : '== 硬盘');
if (os === 'win32') {
  console.log(run('powershell', ['-NoProfile', '-Command', 'Get-PSDrive -PSProvider FileSystem | Format-Table Name,@{n="UsedGB";e={[math]::Round($_.Used/1GB,1)}},@{n="FreeGB";e={[math]::Round($_.Free/1GB,1)}} -AutoSize | Out-String']));
} else {
  console.log(run('df', ['-h', home]));
}

console.log(en ? '== Top 10 processes by memory' : '== 内存占用前 10 的进程');
if (os === 'win32') {
  console.log(run('powershell', ['-NoProfile', '-Command', 'Get-Process | Sort-Object WS -Descending | Select-Object -First 10 Id,ProcessName,@{n="MB";e={[math]::Round($_.WS/1MB)}},StartTime | Format-Table -AutoSize | Out-String']));
} else if (os === 'darwin') {
  console.log(run('sh', ['-c', 'ps -axo pid,rss,etime,comm -m | head -11']));
} else {
  console.log(run('sh', ['-c', 'ps -eo pid,rss,etime,comm --sort=-rss | head -11']));
}

console.log(en ? '== Rebuildable caches (safe to clean after verifying nothing is using them)' : '== 可重建缓存（可清理，但先确认没有正在用的程序）');
const caches = [
  join(home, '.npm', '_cacache'),
  join(home, '.cache'),
  join(home, 'Library', 'Caches'),
  join(home, 'Library', 'Developer', 'Xcode', 'DerivedData'),
  join(home, '.gradle', 'caches'),
  join(home, 'AppData', 'Local', 'Temp'),
];
for (const c of caches) {
  if (!existsSync(c)) continue;
  const size = os === 'win32'
    ? run('powershell', ['-NoProfile', '-Command', `"{0:N1}G" -f ((Get-ChildItem -LiteralPath '${c}' -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum/1GB)`])
    : run('du', ['-sh', c]).split(/\s/)[0];
  console.log(`${size || '?'}\t${c}`);
}

// 守护巡逻、闸门的近况（来自 state/gates.log，零 token 脚本写的）
const gl = join(STATE_DIR, 'gates.log');
console.log(en ? '== Guards and gates (last 24h, from state/gates.log)' : '== 守护和闸门（近 24 小时，来自 state/gates.log）');
if (existsSync(gl)) {
  const since = Date.now() - 86400_000;
  const rows = readFileSync(gl, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')).filter((f) => Date.parse(f[0].replace(' ', 'T')) > since);
  const count = {};
  for (const f of rows) count[`${f[1]} ${f[3] || ''}`.trim()] = (count[`${f[1]} ${f[3] || ''}`.trim()] || 0) + 1;
  console.log(Object.keys(count).length ? Object.entries(count).map(([k, v]) => `${v}\t${k}`).join('\n') : en ? '(no records)' : '（无记录）');
  const errs = rows.filter((f) => f[3] === 'error' || f[3] === 'nudge-failed').length;
  if (errs) console.log(en ? `! ${errs} guard error(s): check the last lines of ${gl}` : `! 有 ${errs} 条守护报错：看 ${gl} 末尾`);
} else console.log(en ? '(no state/gates.log yet)' : '（还没有 state/gates.log）');

// due-scan 状态（0.5.0+，若还没跑过则优雅提示）
const inboxPath = join(STATE_DIR, 'reminders-inbox.json');
const reviewsPath = join(STATE_DIR, 'project-reviews.json');
console.log(en ? '== Dual-track due-scan status' : '== 双轨时间发现（due-scan）状态');
if (existsSync(inboxPath) || existsSync(reviewsPath)) {
  if (existsSync(inboxPath)) {
    try {
      const inbox = JSON.parse(readFileSync(inboxPath, 'utf8'));
      const count = Array.isArray(inbox.items) ? inbox.items.length : 0;
      console.log(en ? `reminders-inbox.json: ${count} item(s) (date: ${inbox.today || 'unknown'})` : `reminders-inbox.json：${count} 条（日期：${inbox.today || '未知'}）`);
    } catch {
      console.log(en ? 'reminders-inbox.json: unreadable' : 'reminders-inbox.json：解析失败');
    }
  }
  if (existsSync(reviewsPath)) {
    try {
      const rv = JSON.parse(readFileSync(reviewsPath, 'utf8'));
      const count = Array.isArray(rv.reviews) ? rv.reviews.length : 0;
      console.log(en ? `project-reviews.json: ${count} project review(s) (date: ${rv.today || 'unknown'})` : `project-reviews.json：${count} 项项目复盘（日期：${rv.today || '未知'}）`);
    } catch {
      console.log(en ? 'project-reviews.json: unreadable' : 'project-reviews.json：解析失败');
    }
  }
} else {
  console.log(en ? '(no due-scan state files yet; run scripts/due-scan.mjs --write-state when ready)' : '（还没有 due-scan 状态文件，启用后跑 scripts/due-scan.mjs --write-state）');
}

// v0.7 治理闭环状态（优化台账 / 信任梯子 / 衰退护栏）
console.log(en ? '== Governance status (v0.7)' : '== 治理闭环状态（v0.7）');
const optPath = process.env.ORCA_KIT_OPT_LEDGER || join(KIT, 'ops', 'optimizations.json');
if (existsSync(optPath)) {
  try {
    const list = JSON.parse(readFileSync(optPath, 'utf8'));
    const todayStr = new Date().toISOString().slice(0, 10);
    const watching = (list || []).filter((e) => e.status === 'watching' || e.status === '观察中');
    const dueCount = watching.filter((e) => e.recheck && e.recheck <= todayStr).length;
    console.log(en ? `optimizations.json: ${watching.length} watching (${dueCount} due)` : `optimizations.json：观察中 ${watching.length} 条（到期 ${dueCount} 条）`);
  } catch {
    console.log(en ? 'optimizations.json: unreadable' : 'optimizations.json：解析失败');
  }
} else {
  console.log(en ? 'optimizations.json: (not initialized yet)' : 'optimizations.json：（尚未启用）');
}
const trustPath = process.env.ORCA_KIT_TRUST_POLICY || join(STATE_DIR, 'trust-ladder.json');
if (existsSync(trustPath)) {
  try {
    const pol = JSON.parse(readFileSync(trustPath, 'utf8'));
    const rules = pol.rules || [];
    const active = rules.filter((r) => r.status === 'active').length;
    const cand = rules.filter((r) => r.status === 'candidate').length;
    const demoted = rules.filter((r) => r.status === 'demoted').length;
    console.log(en ? `trust-ladder.json: ${active} active, ${cand} candidate, ${demoted} demoted` : `trust-ladder.json：生效 ${active} / 候选 ${cand} / 降级 ${demoted}`);
  } catch {
    console.log(en ? 'trust-ladder.json: unreadable' : 'trust-ladder.json：解析失败');
  }
} else {
  console.log(en ? 'trust-ladder.json: (using built-in default template)' : 'trust-ladder.json：（使用内置默认模板）');
}
const decayPath = process.env.ORCA_KIT_DECAY_STATE || join(STATE_DIR, 'decay-guard.json');
if (existsSync(decayPath)) {
  try {
    const st = JSON.parse(readFileSync(decayPath, 'utf8'));
    const counts = {};
    for (const v of Object.values(st.tasks || {})) {
      const s = v?.stage || 'unknown';
      counts[s] = (counts[s] || 0) + 1;
    }
    const summary = Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(', ') || 'none';
    console.log(en ? `decay-guard.json: ${summary}` : `decay-guard.json：${summary}`);
  } catch {
    console.log(en ? 'decay-guard.json: unreadable' : 'decay-guard.json：解析失败');
  }
} else {
  console.log(en ? 'decay-guard.json: (not initialized yet)' : 'decay-guard.json：（尚未启用）');
}

// v0.8 可靠性底座状态（外发台账 / 倒后镜足迹）
console.log(en ? '== Reliability status (v0.8)' : '== 可靠性底座状态（v0.8）');
const ledgerPath = process.env.ORCA_KIT_ACTION_LEDGER || join(STATE_DIR, 'action-ledger.json');
if (existsSync(ledgerPath)) {
  try {
    const ld = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    const actions = Object.values(ld.actions || {});
    const pending = actions.filter((a) => a.status === 'dispatching' || a.status === 'uncertain').length;
    console.log(en ? `action-ledger.json: ${actions.length} action(s) (${pending} needing reconcile)` : `action-ledger.json：${actions.length} 条外发记录（待对账 ${pending} 条）`);
  } catch {
    console.log(en ? 'action-ledger.json: unreadable' : 'action-ledger.json：解析失败');
  }
} else {
  console.log(en ? 'action-ledger.json: (not initialized yet)' : 'action-ledger.json：（尚未启用）');
}
const rvPath = process.env.ORCA_KIT_REARVIEW_LOG || join(STATE_DIR, 'rearview.jsonl');
if (existsSync(rvPath)) {
  try {
    const cutoff = Date.now() - 7 * 86400_000;
    const seen = new Map();
    const rank = { '?': 0, '✓': 1, '!': 2 };
    for (const ln of readFileSync(rvPath, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue;
      const row = JSON.parse(ln);
      const ts = Date.parse(`${row.t}:00Z`);
      if (Number.isFinite(ts) && ts < cutoff) continue;
      const k = `${row.source}::${row.run_id}`;
      const prev = seen.get(k);
      if (!prev || (rank[row.status] ?? 0) >= (rank[prev] ?? 0)) seen.set(k, row.status);
    }
    const anom = [...seen.values()].filter((s) => s === '!' || s === '?').length;
    console.log(en ? `rearview.jsonl (7d): ${seen.size} run(s), ${anom} anomaly/pending` : `rearview.jsonl（近 7 天）：${seen.size} 次运行，异常/未决 ${anom} 条`);
  } catch {
    console.log(en ? 'rearview.jsonl: unreadable' : 'rearview.jsonl：解析失败');
  }
} else {
  console.log(en ? 'rearview.jsonl: (not initialized yet)' : 'rearview.jsonl：（尚未启用）');
}
