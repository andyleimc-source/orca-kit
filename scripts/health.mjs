#!/usr/bin/env node
// 本机健康快照（只读）：硬盘、内存、占资源最多的进程、常见可重建缓存的大小。运维管家每周跑一次。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { freemem, homedir, platform, totalmem, uptime } from 'node:os';
import { join } from 'node:path';
import { langOf, loadConfig } from './lib.mjs';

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
