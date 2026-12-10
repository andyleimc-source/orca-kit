#!/usr/bin/env node
/**
 * 判断指定日期（默认北京时间今天）是否为中国大陆法定工作日。
 * 返回码 0 = 应巡检（普通周一至周五非假期，或国务院调休补班周末）；
 * 返回码 1 = 应跳过（法定节假日或普通周末）。
 * 缓存目录默认 ~/.cache/holiday-cn（可用 HOLIDAY_CN_CACHE_DIR 覆盖）。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CACHE_DIR = process.env.HOLIDAY_CN_CACHE_DIR || join(homedir(), '.cache', 'holiday-cn');

function getShanghaiToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.days)) {
    throw new Error(`Invalid holiday schema from ${url}`);
  }
  return data;
}

async function loadYearCalendar(year) {
  const cachePath = join(CACHE_DIR, `${year}.json`);
  if (existsSync(cachePath)) {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (parsed && Array.isArray(parsed.days)) return parsed;
  }

  const urls = [
    `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
    `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
  ];

  for (const url of urls) {
    try {
      const data = await fetchJsonWithTimeout(url, 8000);
      mkdirSync(CACHE_DIR, { recursive: true });
      const tmpPath = `${cachePath}.tmp-${process.pid}`;
      writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
      renameSync(tmpPath, cachePath);
      return data;
    } catch {
      // Try next mirror
    }
  }

  return null;
}

async function main() {
  const argDate = process.argv[2];
  if (argDate && !/^\d{4}-\d{2}-\d{2}$/.test(argDate)) {
    console.error(`Invalid date argument: ${argDate} (expected YYYY-MM-DD)`);
    process.exitCode = 1;
    return;
  }

  const dateStr = argDate || getShanghaiToday();
  const year = dateStr.slice(0, 4);
  const dow = new Date(`${dateStr}T12:00:00+08:00`).getUTCDay();

  let calendar = null;
  try {
    calendar = await loadYearCalendar(year);
  } catch (err) {
    console.error(`Warning: failed to load ${year} holiday cache (${err.message}); falling back to Mon-Fri`);
  }

  if (!calendar) {
    console.error(`Warning: holiday calendar unavailable for ${year}; falling back to Mon-Fri`);
    if (dow >= 1 && dow <= 5) {
      console.log(`run: ${dateStr} 普通工作日（降级周一至周五判断）`);
      process.exitCode = 0;
    } else {
      console.log(`skip: ${dateStr} 周末（降级周一至周五判断）`);
      process.exitCode = 1;
    }
    return;
  }

  const entry = calendar.days.find((d) => d && d.date === dateStr);
  if (entry) {
    if (entry.isOffDay === true) {
      console.log(`skip: ${dateStr} 法定节假日（${entry.name}）`);
      process.exitCode = 1;
      return;
    }
    if (entry.isOffDay === false) {
      console.log(`run: ${dateStr} 调休补班工作日（${entry.name}）`);
      process.exitCode = 0;
      return;
    }
  }

  if (dow >= 1 && dow <= 5) {
    console.log(`run: ${dateStr} 普通工作日`);
    process.exitCode = 0;
  } else {
    console.log(`skip: ${dateStr} 周末`);
    process.exitCode = 1;
  }
}

await main();
