#!/usr/bin/env node
// decay-guard：指数半衰期防空转降频前置闸（零依赖）。
// 热度阶段：HOT（闲置<72h，最短间隔20h）→ WARM（72-168h，44h）→ COOL（168-336h，92h）→ HIBERNATE（>=336h，休眠跳过）。
// 目标目录出现真实新活动（跳过 [记账]/[bookkeeping] 提交）或手动 touch 时，立即秒醒回 HOT 并放行。
// 子命令：
//   gate <task-id> [--watch <path>] [--now <iso>] [--dry-run]   退出码 0 放行 / 1 跳过（异常 fail-open 退 0）
//   touch <task-id> [--now <iso>]
//   status [task-id] [--json]
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isBookkeeping } from './due-scan.mjs';
import { DRY, STATE_DIR, atomicWriteJson, gateLog, isMainModule, readJson } from './lib.mjs';

export const DEFAULT_THRESHOLDS = {
  warmHours: 72,
  coolHours: 168,
  hibernateHours: 336,
  hotIntervalHours: 20,
  warmIntervalHours: 44,
  coolIntervalHours: 92,
};

export function getDecayStatePath() {
  return process.env.ORCA_KIT_DECAY_STATE || join(STATE_DIR, 'decay-guard.json');
}

export function computeDecayStage(idleHours, thresholds = DEFAULT_THRESHOLDS) {
  const t = { ...DEFAULT_THRESHOLDS, ...(thresholds || {}) };
  if (idleHours >= t.hibernateHours) return { stage: 'HIBERNATE', minIntervalHours: Infinity };
  if (idleHours >= t.coolHours) return { stage: 'COOL', minIntervalHours: t.coolIntervalHours };
  if (idleHours >= t.warmHours) return { stage: 'WARM', minIntervalHours: t.warmIntervalHours };
  return { stage: 'HOT', minIntervalHours: t.hotIntervalHours };
}

export function getWatchActivityMs(watchPath) {
  if (!watchPath) return null;
  const full = resolve(watchPath);
  if (!existsSync(full)) return null;
  const isGit = spawnSync('git', ['-C', full, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8', timeout: 5000 });
  if (isGit.status === 0 && String(isGit.stdout || '').trim() === 'true') {
    const log = spawnSync('git', ['-C', full, 'log', '-n', '20', '--format=%ct%x09%s'], { encoding: 'utf8', timeout: 5000 });
    if (log.status === 0) {
      for (const line of String(log.stdout || '').split(/\r?\n/)) {
        const tab = line.indexOf('\t');
        if (tab < 0) continue;
        const sec = Number(line.slice(0, tab));
        const subj = line.slice(tab + 1);
        if (isBookkeeping(subj)) continue;
        if (Number.isFinite(sec) && sec > 0) return sec * 1000;
      }
    }
  }
  return Math.floor(statSync(full).mtimeMs);
}

export function evaluateDecayGate({ taskState = null, activityMs = null, nowMs = Date.now(), thresholds = DEFAULT_THRESHOLDS }) {
  const prev = taskState || {};
  const prevActivity = Number(prev.lastActivityMs || 0);
  const prevRun = Number(prev.lastRunMs || 0);

  if (activityMs != null && activityMs > prevActivity) {
    return {
      go: true,
      stage: 'HOT',
      idleHours: Number(Math.max(0, (nowMs - activityMs) / 3.6e6).toFixed(1)),
      reason: prevActivity ? 'new real activity detected; woke back to HOT' : 'first activity baseline',
      nextState: { lastActivityMs: activityMs, lastRunMs: nowMs, stage: 'HOT' },
    };
  }

  const effectiveActivity = prevActivity || activityMs || nowMs;
  const idleHours = Math.max(0, (nowMs - effectiveActivity) / 3.6e6);
  const { stage, minIntervalHours } = computeDecayStage(idleHours, thresholds);

  if (!prevRun) {
    return {
      go: true,
      stage,
      idleHours: Number(idleHours.toFixed(1)),
      reason: 'first run',
      nextState: { lastActivityMs: effectiveActivity, lastRunMs: nowMs, stage },
    };
  }

  if (stage === 'HIBERNATE') {
    return {
      go: false,
      stage,
      idleHours: Number(idleHours.toFixed(1)),
      reason: `hibernating after ${Math.round(idleHours)}h idle`,
      nextState: { lastActivityMs: effectiveActivity, lastRunMs: prevRun, stage },
    };
  }

  const sinceRunHours = Math.max(0, (nowMs - prevRun) / 3.6e6);
  if (sinceRunHours < minIntervalHours) {
    return {
      go: false,
      stage,
      idleHours: Number(idleHours.toFixed(1)),
      reason: `${stage} backoff (${sinceRunHours.toFixed(1)}h < ${minIntervalHours}h)`,
      nextState: { lastActivityMs: effectiveActivity, lastRunMs: prevRun, stage },
    };
  }

  return {
    go: true,
    stage,
    idleHours: Number(idleHours.toFixed(1)),
    reason: `${stage} interval elapsed (${sinceRunHours.toFixed(1)}h >= ${minIntervalHours}h)`,
    nextState: { lastActivityMs: effectiveActivity, lastRunMs: nowMs, stage },
  };
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const nowMs = opt('--now') ? Date.parse(opt('--now')) : Date.now();
  const statePath = getDecayStatePath();
  const store = readJson(statePath, { tasks: {} });
  store.tasks = store.tasks || {};

  if (cmd === 'gate') {
    const taskId = args.find((a) => !a.startsWith('--'));
    if (!taskId) {
      console.error('Usage: decay-guard.mjs gate <task-id> [--watch <path>] [--now <iso>] [--dry-run]');
      process.exit(2);
    }
    try {
      const activityMs = getWatchActivityMs(opt('--watch'));
      const res = evaluateDecayGate({ taskState: store.tasks[taskId], activityMs, nowMs });
      if (!DRY) {
        store.tasks[taskId] = res.nextState;
        atomicWriteJson(statePath, store);
        gateLog('decay-guard', taskId, res.go ? 'go' : 'skip', `${res.stage}: ${res.reason}`);
      }
      console.log(`${res.go ? 'go' : 'skip'}: ${taskId} [${res.stage}] ${res.reason}`);
      process.exit(res.go ? 0 : 1);
    } catch (err) {
      gateLog('decay-guard', taskId, 'go', `error: ${String(err.message).slice(0, 100)}`);
      console.log(`go: ${taskId} decay-guard error, pass`);
      process.exit(0);
    }
  }

  if (cmd === 'touch') {
    const taskId = args.find((a) => !a.startsWith('--'));
    if (!taskId) {
      console.error('Usage: decay-guard.mjs touch <task-id> [--now <iso>]');
      process.exit(2);
    }
    store.tasks[taskId] = { ...(store.tasks[taskId] || {}), lastActivityMs: nowMs, stage: 'HOT' };
    if (!DRY) atomicWriteJson(statePath, store);
    console.log(`${DRY ? '[dry-run] ' : ''}touched ${taskId} -> HOT`);
    return;
  }

  if (cmd === 'status') {
    const taskId = args.find((a) => !a.startsWith('--'));
    const data = taskId ? { [taskId]: store.tasks[taskId] || null } : store.tasks;
    if (args.includes('--json')) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    const keys = Object.keys(data);
    if (!keys.length) {
      console.log('(no tasks tracked in decay-guard)');
      return;
    }
    for (const k of keys) {
      const s = data[k];
      console.log(s ? `${k}: ${s.stage} (lastActivity=${new Date(s.lastActivityMs).toISOString()})` : `${k}: untracked`);
    }
    return;
  }

  console.error('decay-guard.mjs gate <task-id> [--watch <path>] | touch <task-id> | status [task-id]');
  process.exit(2);
}

if (isMainModule(import.meta.url)) main();
