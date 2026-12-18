#!/usr/bin/env node
// collab-audit：两个 Bot 之间、Bot 和干活会话之间的协作体检。零 token，只读。
// 查那些会导致重复、延迟、卡死、浪费的问题：
//   急（守护巡逻每 10 分钟带上，新出现才叫醒运维管家）
//     dup-t      两个 Bot 各有一张没关的卡、同一个任务号（各干一遍）
//     guard      worker-guard 近 24 小时报错（45/90 分钟保险可能失灵）
//     runaway    干活会话跑过了叫停线还活着
//     parallel   同时在跑的干活会话超过上限
//   周（运维管家每周体检时读）
//     ops-ext    运维管家名下有对外沟通类的卡（越界，应归工作执行官）
//     once-home  一次性任务跑进主对话（对话越滚越长）
//     once-grace 一次性任务错过补跑宽限过长（电脑睡醒后过点照发）
//     chat-loop  不密的定时任务复用同一个对话（历史越滚越长，每次调用重发全部历史）
//     wake-rate  没有闸门的定时任务 7 天叫醒 AI 太多次（该加闸门）
//     reconcile  值班对账 7 天放行太多次（闸门没挡住，或值班说明频繁在改）
// 用法：
//   node scripts/collab-audit.mjs             只打印比上一份新出现的问题，并记下基线
//   node scripts/collab-audit.mjs --all       全部打印，不记基线（--urgent 只看急项，--weekly 只看周项）
//   node scripts/collab-audit.mjs --json      输出 JSON，不记基线
//   node scripts/collab-audit.mjs --gate      给 precheck 用：有「新的」急项（同一项 24 小时内不重复）退出 0 并打印，否则退出 1
// 状态：~/.orca-kit/state/collab-audit.json；日志 state/gates.log。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STATE_DIR, T_CODE, argv, botNames, listAutomations, loadConfig, orca, readJson, writeJson } from './lib.mjs';
import { guardLimits, liveWorkers } from './workers.mjs';

const cfg = loadConfig({ required: false }) || { lang: 'zh' };
const en = cfg.lang === 'en';
const t = (zh, e) => (en ? e : zh);
const names = botNames(cfg);
const flag = (k) => argv.includes(k);
const { hardMin, maxParallel } = guardLimits(cfg);
const STATE = join(STATE_DIR, 'collab-audit.json');
const CLOSED = /^(done|cancel|closed|dropped)/i;
const EXT = /回复待批|发信|私信|邮件|群消息|加好友|外联|reply pending|send|outreach|email|DM|message to/i;
const TIMED = /会前|提醒|发送|发出|群发|截止|reminder|send|deadline/i;
const found = [];
const add = (kind, id, urgent, text) => found.push({ key: `${kind}:${id}`, kind, urgent, text });

function openItems(bot) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const r = orca(['bot', 'item', 'list', '--bot', bot, '--limit', '100', ...(cursor ? ['--cursor', String(cursor)] : [])], { json: true, allowFail: true })?.result;
    if (!r) break;
    for (const it of r.items || []) if (!CLOSED.test(it.status || '')) out.push(it);
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return out;
}

// 每天大约跑几次（只认 5 段 cron；认不出按 1 次算）
function perDay(rrule) {
  const f = String(rrule || '').trim().split(/\s+/);
  if (f.length !== 5) return 1;
  const count = (s, max) => {
    let n = 0;
    for (const part of s.split(',')) {
      const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
      if (!m) return 1;
      const [lo, hi] = m[1] === '*' ? [0, max - 1] : m[1].includes('-') ? m[1].split('-').map(Number) : [Number(m[1]), m[2] ? max - 1 : Number(m[1])];
      n += Math.floor((hi - lo) / Number(m[2] || 1)) + 1;
    }
    return n;
  };
  return count(f[0], 60) * count(f[1], 24);
}

const woke = (r) => r.status !== 'skipped_precheck';

// ---- 急项 ----
const mine = {};
for (const [k, b] of Object.entries(names)) mine[k] = openItems(b);
const byT = new Map();
for (const [k, list] of Object.entries(mine)) {
  for (const it of list) for (const tc of new Set((it.title || '').match(T_CODE) || [])) (byT.get(tc) || byT.set(tc, []).get(tc)).push({ bot: names[k], n: it.number, kind: k });
}
for (const [tc, list] of byT) {
  if (new Set(list.map((x) => x.kind)).size > 1) add('dup-t', tc, true, t(`${tc} 在两个 Bot 名下各有一张没关的卡（${list.map((x) => `#${x.n} ${x.bot}`).join('、')}），会各干一遍。留一张，另一张取消或转派。`, `${tc} has open items under both Bots (${list.map((x) => `#${x.n} ${x.bot}`).join(', ')}) so both will do the job. Keep one; cancel or reassign the other.`));
}
const gl = join(STATE_DIR, 'gates.log');
if (existsSync(gl)) {
  const since = Date.now() - 86400_000;
  const errs = readFileSync(gl, 'utf8').split('\n').filter((l) => {
    const f = l.split('\t');
    return f[1] === 'worker-guard' && f[3] === 'error' && Date.parse(f[0].replace(' ', 'T')) > since;
  });
  if (errs.length) add('guard', 'errors', true, t(`worker-guard 近 24 小时有 ${errs.length} 次读不到干活会话的开始时间，超时保险可能失灵。检查 orca orchestration worker-show --full 的输出结构。`, `worker-guard could not read a worker start time ${errs.length} time(s) in 24h; the time-limit safety net may be broken. Check the shape of orca orchestration worker-show --full output.`));
}
const live = liveWorkers(cfg);
for (const w of live) if (w.ageMin != null && w.ageMin > hardMin + 10) add('runaway', w.dispatchId, true, t(`干活会话 ${w.dispatchId}（${w.where}）已跑 ${Math.round(w.ageMin)} 分钟还活着，叫停没生效。`, `Worker ${w.dispatchId} (${w.where}) has run ${Math.round(w.ageMin)} min and is still alive; the stop did not take effect.`));
if (live.length > maxParallel) add('parallel', 'now', true, t(`同时有 ${live.length} 个干活会话在跑，超过上限 ${maxParallel}。`, `${live.length} workers are running at once, over the cap of ${maxParallel}.`));

// ---- 周项（--gate / --urgent 只要急项，跳过，省得每 10 分钟的巡逻白查）----
if (!(flag('--gate') || flag('--urgent'))) {
for (const it of mine.ops || []) if (EXT.test(it.title || '')) add('ops-ext', `#${it.number}`, false, t(`运维管家名下有对外沟通类的卡 #${it.number}「${it.title}」，应归工作执行官：转派，不要让运维管家去联系人。`, `Ops Guard owns an outreach-type item #${it.number} "${it.title}". It belongs to Work Chief: reassign it.`));
const autos = listAutomations();
for (const a of autos) {
  if (a.enabled === false) continue;
  const runsIn = a.bot?.runsIn;
  const once = !!a.once;
  if (once && runsIn !== 'new') add('once-home', a.id.slice(0, 8), false, t(`一次性任务「${a.name}」跑进主对话（runsIn=${runsIn}），应改成新对话。`, `One-off task "${a.name}" runs in the Home chat (runsIn=${runsIn}); it should run in a new chat.`));
  const grace = a.missedRunGraceMinutes ?? 0;
  if (once && (grace > 60 || (TIMED.test(a.name + ' ' + (a.prompt || '').slice(0, 200)) && grace > 15))) add('once-grace', a.id.slice(0, 8), false, t(`一次性任务「${a.name}」错过补跑宽限 ${grace} 分钟，睡醒后会补发过时的内容。时效类设 15，其余 60。`, `One-off task "${a.name}" has a ${grace}-minute missed-run grace; after sleep it replays stale content. Use 15 for time-critical, 60 otherwise.`));
  if (!once && runsIn === 'chat' && perDay(a.rrule) < 12) add('chat-loop', a.id.slice(0, 8), false, t(`定时任务「${a.name}」复用同一个对话，历史越滚越长。每天一次的改成每次新开对话。`, `Scheduled task "${a.name}" reuses one chat so history keeps growing. Daily tasks should open a new chat each run.`));
  if (!once && !a.precheck?.command) {
    const runs = orca(['automations', 'runs', '--id', a.id, '--limit', '40'], { json: true, allowFail: true })?.result?.runs || [];
    const wk = runs.filter((r) => woke(r) && Date.now() - (r.startedAt || r.createdAt || 0) < 7 * 86400_000).length;
    if (wk >= 10) add('wake-rate', a.id.slice(0, 8), false, t(`定时任务「${a.name}」没有闸门，7 天叫醒 AI ${wk} 次。想想「没有新输入时怎么不叫醒」，加一个闸门（docs/dispatch.md「省 token」）。`, `Scheduled task "${a.name}" has no gate and woke the AI ${wk} times in 7 days. Add a gate so it does not wake without new input (docs/dispatch.md, token savings).`));
  }
}
if (existsSync(gl)) {
  const since = Date.now() - 7 * 86400_000;
  const go = readFileSync(gl, 'utf8').split('\n').filter((l) => {
    const f = l.split('\t');
    return f[1] === 'gate:reconcile' && f[3] === 'go' && Date.parse(f[0].replace(' ', 'T')) > since;
  }).length;
  if (go >= 4) add('reconcile', 'rate', false, t(`值班对账 7 天放行了 ${go} 次。值班说明在频繁改，或者闸门没挡住，看 state/gates.log。`, `Duty sync passed its gate ${go} times in 7 days: either duty sections change often or the gate is not holding. See state/gates.log.`));
}

}

// ---- 输出 ----
let list = found.filter((f) => (flag('--urgent') ? f.urgent : flag('--weekly') ? !f.urgent : true));
const st = readJson(STATE, { seen: {}, notified: {} });

if (flag('--gate')) {
  const now = Date.now();
  const fresh = found.filter((f) => f.urgent && now - (st.notified[f.key] || 0) > 86400_000);
  for (const f of fresh) st.notified[f.key] = now;
  for (const k of Object.keys(st.notified)) if (!found.some((f) => f.key === k) && now - st.notified[k] > 86400_000) delete st.notified[k];
  if (fresh.length) writeJson(STATE, st);
  for (const f of fresh) console.log(`[${f.kind}] ${f.text}`);
  process.exit(fresh.length ? 0 : 1);
}
if (flag('--json')) {
  console.log(JSON.stringify(list, null, 2));
  process.exit(0);
}
if (!flag('--all')) {
  const seen = st.seen || {};
  const now = Date.now();
  const fresh = list.filter((f) => !seen[f.key]);
  for (const f of list) seen[f.key] = now;
  for (const k of Object.keys(seen)) if (!found.some((f) => f.key === k)) delete seen[k]; // 已解决的从基线里去掉，再出现算新
  st.seen = seen;
  writeJson(STATE, st);
  list = fresh;
}
if (!list.length) {
  console.log(t('协作体检：没有新问题。', 'Collaboration audit: nothing new.'));
} else {
  console.log(t('## 协作体检', '## Collaboration audit'));
  for (const f of list) console.log(`- ${f.urgent ? t("[急] ", "[urgent] ") : ""}${f.kind}${en ? ": " : "："}${f.text}`);
}
