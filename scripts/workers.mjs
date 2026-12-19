// 干活会话（orca orchestration worker）的共用函数：数在跑的、算跑了多久、超时提醒和叫停。worker-guard、collab-audit、patrol 共用。
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORCA, STATE_DIR, botNames, gateLog, loadConfig, orca, readJson, writeJson } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();

export function guardLimits(cfg) {
  const g = cfg?.guard || {};
  return { softMin: g.softMin ?? 45, hardMin: g.hardMin ?? 90, maxParallel: g.maxParallel ?? 4 };
}

// dispatchedAt 可能是 ISO（带或不带时区，不带按 UTC）或毫秒数
function toMs(v) {
  if (v == null) return NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (/^\d{12,}$/.test(s)) return Number(s);
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
}

// 在跑的干活会话。注意：worker-show --full 输出是多行缩进 JSON，开始时间在 result.dispatch.dispatchedAt 下（2026-12 踩过的坑）。
export function liveWorkers(cfg = loadConfig({ required: false })) {
  const names = botNames(cfg || {});
  const list = orca(['orchestration', 'worker-list', '--terminal-state', 'active'], { json: true, allowFail: true });
  const rows = (list?.result?.workers || []).filter((w) => w.outcome === 'in_progress' && w.liveness === 'live');
  const out = [];
  for (const w of rows) {
    const ws = w.workspace || '';
    const root = norm(cfg?.workRoot);
    const bot = root && norm(ws).includes(root) ? names.work : names.ops; // 工作目录里的归工作执行官，其余归运维管家
    let startedMs = NaN;
    let error = null;
    const show = orca(['orchestration', 'worker-show', '--dispatch', w.dispatchId, '--full'], { json: true, allowFail: true });
    if (show?.result) startedMs = toMs(show.result.dispatch?.dispatchedAt ?? show.result.dispatchedAt);
    if (Number.isNaN(startedMs)) error = 'cannot read dispatchedAt';
    out.push({ dispatchId: w.dispatchId, workspace: ws, where: ws.split('::').pop(), bot, startedMs, ageMin: Number.isNaN(startedMs) ? null : (Date.now() - startedMs) / 60000, error });
  }
  return out;
}

function tell(bot, msg, dry) {
  const a = [join(HERE, 'bot-duty.mjs'), 'tell', bot, msg, ...(dry ? ['--dry-run'] : [])];
  spawnSync(process.execPath, a, { stdio: dry ? 'inherit' : 'ignore' });
}

// 一轮守护：45 分钟提醒收尾（只提醒一次）、90 分钟叫停并转告派它的 Bot、同时在跑超过上限就转告各 Bot 别再加派。
export function guardRound({ dry = false } = {}) {
  const cfg = loadConfig({ required: false }) || {};
  const en = cfg.lang === 'en';
  const { softMin, hardMin, maxParallel } = guardLimits(cfg);
  const file = join(STATE_DIR, 'worker-guard.json');
  const st = readJson(file, { soft: {}, hard: {}, par: {} });
  const live = liveWorkers(cfg);
  const now = Date.now();
  const perBot = {};
  const lines = [];
  for (const w of live) {
    (perBot[w.bot] ||= []).push(w.dispatchId);
    if (w.ageMin == null) {
      gateLog('worker-guard', w.dispatchId, 'error', w.error);
      continue;
    }
    const age = Math.round(w.ageMin);
    if (w.ageMin > hardMin && !st.hard[w.dispatchId]) {
      lines.push(`stop ${w.dispatchId} ${age}min ${w.where}`);
      if (!dry) spawnSync(ORCA, ['orchestration', 'worker-stop', '--dispatch', w.dispatchId, '--json'], { stdio: 'ignore', shell: process.platform === 'win32' });
      st.hard[w.dispatchId] = now;
      gateLog('worker-guard', w.dispatchId, 'stop', `${age}min`, w.where);
      tell(
        w.bot,
        en
          ? `worker-guard: the worker ${w.dispatchId} you dispatched (${w.where}) ran ${age} minutes and was stopped at the ${hardMin}-minute cap. Check what it did with: orca orchestration worker-read --dispatch ${w.dispatchId}; split the rest into smaller jobs, do not re-dispatch as is.`
          : `worker-guard：你派的干活会话 ${w.dispatchId}（${w.where}）跑了 ${age} 分钟，已按 ${hardMin} 分钟上限叫停。用 orca orchestration worker-read --dispatch ${w.dispatchId} 看它做到哪，剩下的拆小了再派，别原样重派。`,
        dry
      );
    } else if (w.ageMin > softMin && !st.soft[w.dispatchId] && !st.hard[w.dispatchId]) {
      lines.push(`nudge ${w.dispatchId} ${age}min ${w.where}`);
      const msg = en
        ? `worker-guard: you have run ${softMin} minutes. Stop per the task spec: report with worker_done what is done and where you are stuck, and do not start new sub-steps. You will be force-stopped at ${hardMin} minutes.`
        : `worker-guard：你已经跑了 ${softMin} 分钟。按任务卡停下，用 worker_done 报告做到哪、卡在哪，不要再开新的子步骤。${hardMin} 分钟会被强制叫停。`;
      let ok = true;
      if (!dry) {
        // 尽力而为：在没有终端的环境里 send 可能失败，失败就只记日志，90 分钟的叫停照样兜底
        const r = spawnSync(ORCA, ['orchestration', 'send', '--to', `dispatch:${w.dispatchId}`, '--subject', 'timeout notice', '--body', msg, '--json'], { stdio: 'ignore', shell: process.platform === 'win32' });
        ok = r.status === 0;
      }
      st.soft[w.dispatchId] = now;
      gateLog('worker-guard', w.dispatchId, ok ? 'nudge' : 'nudge-failed', `${age}min`, w.where);
    }
  }
  if (live.length > maxParallel) {
    for (const [bot, ids] of Object.entries(perBot)) {
      if (now - (st.par[bot] || 0) < 3600_000) continue;
      st.par[bot] = now;
      lines.push(`parallel ${bot} ${ids.length}/${live.length}`);
      gateLog('worker-guard', bot, 'parallel', `${ids.length}/${live.length}`);
      tell(
        bot,
        en
          ? `worker-guard: ${live.length} workers are running at once (cap ${maxParallel} across both Bots), ${ids.length} of them yours. Wait for the current ones to finish before dispatching more; merge repetitive waves into one script.`
          : `worker-guard：同时有 ${live.length} 个干活会话在跑（两个 Bot 合计上限 ${maxParallel}），你名下 ${ids.length} 个。先等手上的收尾再派新的，同类波次合成一个脚本，免得把额度烧空。`,
        dry
      );
    }
  }
  for (const k of ['soft', 'hard']) st[k] = Object.fromEntries(Object.entries(st[k]).filter(([, t]) => now - t < 86400_000));
  if (!dry) writeJson(file, st);
  return { live: live.length, perBot: Object.fromEntries(Object.entries(perBot).map(([b, i]) => [b, i.length])), actions: lines };
}

// 纯函数：格式化在途干活会话实时看板，便于单测和 CLI 复用。
// status: 'ok' | 'warn' (>= softMin) | 'stop' (>= hardMin) | 'unknown' (ageMin == null)
export function formatWorkerStatus(workers = [], limits = guardLimits(), { en = false, json = false } = {}) {
  const { softMin = 45, hardMin = 90, maxParallel = 4 } = limits || {};
  const rows = workers.map((w) => {
    const ageMin = w.ageMin == null || Number.isNaN(w.ageMin) ? null : Math.round(w.ageMin);
    let status = 'ok';
    if (ageMin == null) status = 'unknown';
    else if (ageMin >= hardMin) status = 'stop';
    else if (ageMin >= softMin) status = 'warn';
    const dir = w.where || String(w.workspace || '').split('::').pop() || '-';
    return {
      dispatchId: w.dispatchId || '',
      bot: w.bot || '-',
      where: dir,
      ageMin,
      status,
      error: w.error || null,
    };
  });
  const payload = {
    count: rows.length,
    maxParallel,
    softMin,
    hardMin,
    workers: rows,
  };
  if (json) return JSON.stringify(payload, null, 2);

  if (!rows.length) {
    return en
      ? `Active workers: 0 / ${maxParallel} (none running)`
      : `当前在途干活会话：0 / ${maxParallel}（无）`;
  }

  const labelOf = (s) => {
    if (s === 'stop') return en ? 'stop (over hard limit)' : 'stop（超限）';
    if (s === 'warn') return en ? 'warn (suspected stall)' : 'warn（疑似卡住）';
    if (s === 'unknown') return en ? 'unknown' : '未知';
    return en ? 'ok' : '正常';
  };
  const header = en
    ? `Active workers: ${rows.length} / ${maxParallel} (warn >= ${softMin}m, stop >= ${hardMin}m)`
    : `当前在途干活会话：${rows.length} / ${maxParallel}（>= ${softMin} 分钟疑似卡住，>= ${hardMin} 分钟超限）`;
  const body = rows.map((r) => {
    const ageText = r.ageMin == null ? '?' : `${r.ageMin}m`;
    const idText = r.dispatchId ? ` [${r.dispatchId}]` : '';
    return `- ${r.bot} | ${r.where} | ${ageText} | ${labelOf(r.status)}${idText}`;
  });
  return [header, ...body].join('\n');
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const args = process.argv.slice(2);
  const cmd = args.find((a) => !a.startsWith('--')) || 'status';
  const json = args.includes('--json');
  if (cmd === 'status') {
    const cfg = loadConfig({ required: false }) || {};
    const en = cfg.lang === 'en';
    const live = liveWorkers(cfg);
    console.log(formatWorkerStatus(live, guardLimits(cfg), { en, json }));
  } else {
    console.log('workers status [--json]');
    process.exit(2);
  }
}
