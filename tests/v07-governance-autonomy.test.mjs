import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { buildTellPrompt } from '../scripts/bot-duty.mjs';
import {
  evaluateBotCardFlow,
  lintCardSpec,
  parseFpCmdSpec,
  parseFpKvSpec,
  renderCard,
  verifyFingerprints,
} from '../scripts/bot-card.mjs';
import {
  formatCatalog,
  loadCatalog,
} from '../scripts/connectors.mjs';
import {
  computeDecayStage,
  evaluateDecayGate,
} from '../scripts/decay-guard.mjs';
import { scanWorkspace } from '../scripts/due-scan.mjs';
import {
  auditLedgers,
  evalLedgerRow,
  findImpact,
  parseLedgerRows,
} from '../scripts/duty-ledger.mjs';
import { walkMd } from '../scripts/lib.mjs';
import {
  addOptimization,
  closeOptimization,
  dueOptimizations,
} from '../scripts/opt-ledger.mjs';
import {
  activateRule,
  appendTrustAudit,
  demoteRule,
  evaluateCardTrust,
  loadTrustPolicy,
  summarizeTrustAudit,
} from '../scripts/trust-ladder.mjs';
import { scanWip, setTaskWipPool } from '../scripts/wip-guard.mjs';
import { parseReceipt, splitFileTokens, verifyReceipt } from '../scripts/worker-accept.mjs';

function makeTmp(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeRel(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 10_000 });
}

test('bugfixes: seed-bots imports BOTS_DIR, install-kit copies GEMINI.md, buildTellPrompt distinguishes --home vs new, walkMd ignores broken symlinks', () => {
  const seedSrc = readFileSync('scripts/seed-bots.mjs', 'utf8');
  assert.match(seedSrc, /import\s*\{[^}]*\bBOTS_DIR\b[^}]*\}\s*from\s*'\.\/lib\.mjs'/);

  const installSrc = readFileSync('scripts/install-kit.mjs', 'utf8');
  assert.match(installSrc, /'GEMINI\.md'/);

  const homeZh = buildTellPrompt({ msg: '请看进展', where: 'chat', en: false });
  assert.doesNotMatch(homeZh, /新开的对话/);
  assert.match(homeZh, /主对话/);

  const homeEn = buildTellPrompt({ msg: 'check status', where: 'chat', en: true });
  assert.doesNotMatch(homeEn, /fresh chat/);
  assert.match(homeEn, /Home chat/);

  const newZh = buildTellPrompt({ msg: '请看进展', where: 'new', en: false });
  assert.match(newZh, /新开的对话/);

  const newEn = buildTellPrompt({ msg: 'check status', where: 'new', en: true });
  assert.match(newEn, /fresh chat/);

  const dir = makeTmp('orca-kit-walk-');
  try {
    writeRel(dir, 'real.md', '# hello\n');
    symlinkSync(join(dir, 'missing-target.md'), join(dir, 'broken.md'));
    const found = walkMd(dir);
    assert.equal(found.length, 1);
    assert.ok(found[0].endsWith('real.md'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('due-scan: wip_pool parked mutes routine reminders and big_limited while exempting hard due', () => {
  const dir = makeTmp('orca-kit-due-wip-');
  try {
    writeRel(dir, 'projects/P01-demo/progress.md', '---\ncode: P01\nshort: Demo\nstatus: active\n---\n# P01\n');
    const oldTime = new Date('2026-12-01T00:00:00Z');
    const pFile = join(dir, 'projects/P01-demo/progress.md');
    utimesSync(pFile, oldTime, oldTime);

    writeRel(
      dir,
      'projects/P01-demo/tasks/T01-parked-soft/progress.md',
      '---\ncode: T01\nshort: Parked soft\nstatus: in-progress\nwip_pool: parked\nnext_at: 2026-12-10\nblocked: waiting\n---\n'
    );
    writeRel(
      dir,
      'projects/P01-demo/tasks/T02-parked-hard/progress.md',
      '---\ncode: T02\nshort: Parked hard\nstatus: in-progress\nwip_pool: parked\ndue: 2026-12-23\n---\n'
    );

    const res = scanWorkspace({ root: dir, scope: 'test', today: '2026-12-24' });
    assert.equal(res.summary.parked_tasks, 2);
    assert.equal(res.items.some((i) => i.code === 'T01'), false);
    const hardItem = res.items.find((i) => i.code === 'T02');
    assert.ok(hardItem);
    assert.equal(hardItem.bucket, 'b');
    assert.equal(hardItem.hard_due_exempt, true);
    const proj = res.projects.find((p) => p.code === 'P01');
    assert.equal(proj.parked_count, 2);
    assert.equal(proj.big_limited, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('duty-ledger: parses ZH/EN tables, blocks paused/expired/orphan/cycle, computes impact and audit', () => {
  const zhPlan = [
    '# P01',
    '## 值班说明',
    '- 归谁：工作执行官',
    '### 定时与资源账本',
    '| id | 子线 | 角色 | 依赖 | 任务名 | 状态 | 截止日 | 关联资源 |',
    '|---|---|---|---|---|---|---|---|',
    '| p01-up | 外联 | 上游 | 外联:下游 | 值班·P01 外联·早扫 | active | - | - |',
    '| p01-down | 外联 | 下游 | - | 值班·P01 外联·执行 | paused | - | - |',
    '| p01-exp | 复查 | 独立 | - | 值班·P01 复查·月扫 | active | 2026-12-01 | - |',
    '| p01-cyc-a | 环 | 上游 | p01-cyc-b | 值班·P01 环A | active | - | - |',
    '| p01-cyc-b | 环 | 上游 | p01-cyc-a | 值班·P01 环B | active | - | - |',
  ].join('\n');

  const zhRows = parseLedgerRows(zhPlan);
  assert.equal(zhRows.length, 5);
  assert.equal(evalLedgerRow(zhRows[0], zhRows, '2026-12-24').code, 'ORPHAN_UPSTREAM');
  assert.equal(evalLedgerRow(zhRows[1], zhRows, '2026-12-24').code, 'STATUS_PAUSED');
  assert.equal(evalLedgerRow(zhRows[2], zhRows, '2026-12-24').code, 'EXPIRED');
  assert.equal(evalLedgerRow(zhRows[3], zhRows, '2026-12-24').code, 'ORPHAN_UPSTREAM');

  const enPlan = [
    '# P02',
    '## Duty',
    '- Owner: Work Chief',
    '### Duty & Resource Ledger',
    '| id | line | role | dep | name | status | expires | resources |',
    '|---|---|---|---|---|---|---|---|',
    '| p02-up | outreach | upstream | outreach:downstream | Duty · P02 Outreach · Scan | active | - | - |',
    '| p02-down | outreach | downstream | - | Duty · P02 Outreach · Run | active | 2026-12-30 | - |',
  ].join('\n');
  const enRows = parseLedgerRows(enPlan);
  assert.equal(enRows.length, 2);
  assert.equal(evalLedgerRow(enRows[0], enRows, '2026-12-24').ok, true);

  const dir = makeTmp('orca-kit-ledger-');
  try {
    writeRel(dir, 'projects/P01-demo/progress.md', '---\ncode: P01\nstatus: active\n---\n');
    writeRel(dir, 'projects/P01-demo/plan.md', zhPlan);
    const automations = [
      { id: 'a1', name: '值班·P01 外联·执行', enabled: true },
      { id: 'a2', name: '值班·P99 未登记·日报', enabled: true },
    ];
    const impact = findImpact({ root: dir, target: '外联', todayStr: '2026-12-24', automations });
    assert.equal(impact.rows.length, 2);
    assert.equal(impact.automations.length, 1);

    const audit = auditLedgers({ root: dir, todayStr: '2026-12-24', automations });
    const kinds = new Set(audit.findings.map((f) => f.kind));
    assert.ok(kinds.has('orphan_upstream'));
    assert.ok(kinds.has('expired_active'));
    assert.ok(kinds.has('ledger_orca_drift'));
    assert.ok(kinds.has('unledgered_duty'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('wip-guard: check scoring/over-limit and atomic park/unpark preserving status and due', () => {
  const dir = makeTmp('orca-kit-wip-');
  try {
    writeRel(dir, 'projects/P01-focus/tasks/T01-a/progress.md', '---\ncode: T01\nshort: Focus High\nstatus: in-progress\nimportance: 高\ndue: 2026-12-26\n---\n# T01\n');
    writeRel(dir, 'projects/P02-other/tasks/T02-b/progress.md', '---\ncode: T02\nshort: Other High\nstatus: in-progress\nimportance: high\n---\n# T02\n');
    const scan1 = scanWip({ root: dir, maxActive: 1, maxHigh: 1, focusProjects: ['P01'], todayStr: '2026-12-24' });
    assert.equal(scan1.active_over, 1);
    assert.equal(scan1.high_over, 1);
    assert.equal(scan1.keep_high[0].code, 'T01');
    assert.equal(scan1.demote_high[0].code, 'T02');

    const t2Path = join(dir, 'projects/P02-other/tasks/T02-b/progress.md');
    setTaskWipPool(t2Path, 'park', 'deferred this week');
    const parkedText = readFileSync(t2Path, 'utf8');
    assert.match(parkedText, /status: in-progress/);
    assert.match(parkedText, /wip_pool: parked/);
    assert.match(parkedText, /wip_pool_reason: "deferred this week"/);

    setTaskWipPool(t2Path, 'unpark');
    const unparkedText = readFileSync(t2Path, 'utf8');
    assert.doesNotMatch(unparkedText, /wip_pool:/);
    assert.match(unparkedText, /status: in-progress/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('trust-ladder: L0 overrides active L2, internal-only guards Reply/external channels, activate/demote/audit', () => {
  const dir = makeTmp('orca-kit-trust-');
  try {
    const base = loadTrustPolicy({ en: false });
    const l2Hit = evaluateCardTrust({ type: '拍板', title: '核验并归档旧任务', summary: '内部任务已核验完毕' }, base);
    assert.equal(l2Hit.decision, 'auto_execute');
    assert.equal(l2Hit.rule.id, 'internal.archive_close');

    const l0Override = evaluateCardTrust({ type: '拍板', title: '核验并归档合同付款', summary: '涉及付款需先批' }, base);
    assert.equal(l0Override.decision, 'must_approve');

    const replyBlocked = evaluateCardTrust({ type: '回消息', title: '核验并归档', summary: '回给客户', reply: { to: 'Client · Email', text: 'done' } }, base);
    assert.equal(replyBlocked.decision, 'approve');

    const candBefore = evaluateCardTrust({ type: '回消息', title: '内部收到确认回执', summary: '同步进展', messages: [{ channel: '内部群' }], reply: { to: '团队内部群', text: '收到' } }, base);
    assert.equal(candBefore.decision, 'approve');

    const { policy: activated } = activateRule(base, 'cand.team_internal_ack', 'owner', '2026-12-24');
    const candAfter = evaluateCardTrust({ type: '回消息', title: '内部收到确认回执', summary: '同步进展', messages: [{ channel: '内部群' }], reply: { to: '团队内部群', text: '收到' } }, activated);
    assert.equal(candAfter.decision, 'auto_execute');

    const blockedExternal = evaluateCardTrust({ type: '回消息', title: '内部收到确认回执', summary: '同步进展', messages: [{ channel: 'Email' }], reply: { to: 'user@example.com', text: 'ok' } }, activated);
    assert.equal(blockedExternal.decision, 'approve');

    const { policy: demoted, rule } = demoteRule(activated, 'cand.team_internal_ack', 'sent wrong wording', '2026-12-24');
    assert.equal(rule.status, 'demoted');
    assert.equal(evaluateCardTrust({ type: '回消息', title: '内部收到确认回执', summary: '同步进展', messages: [{ channel: '内部群' }], reply: { to: '团队内部群', text: '收到' } }, demoted).decision, 'approve');

    const logPath = join(dir, 'trust.jsonl');
    appendTrustAudit({ rule: 'internal.archive_close', summary: 'closed old task', code: 'T10' }, logPath);
    const sum = summarizeTrustAudit(logPath, 7);
    assert.equal(sum.total, 1);
    assert.equal(sum.by_rule['internal.archive_close'], 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bot-card: lint, render hides internals, trust exit 4, fingerprints pass then fail exit 5 on change', () => {
  const dir = makeTmp('orca-kit-card-');
  try {
    const srcFile = writeRel(dir, 'source.txt', 'v1 original text\n');
    const badLint = lintCardSpec({ type: '拍板', title: 'T123 run node /a/b/c', summary: '' }, { en: false });
    assert.ok(badLint.length >= 3);

    const longMsgs = Array.from({ length: 8 }, (_, i) => ({
      from: i % 2 === 0 ? 'You' : 'Peer',
      channel: 'Email',
      at: `2026-12-24T0${i}:00:00Z`,
      text: `Verbatim line ${i}`,
    }));
    const rendered = renderCard(
      {
        code: 'T777',
        type: 'Reply',
        title: 'Confirm meeting time',
        messages: longMsgs,
        reply: { to: 'Peer · Email', text: 'Works for me.' },
        summary: 'Confirming Tuesday slot.',
        exec: { Send: 'secret-command --confirm abc' },
      },
      { en: true }
    );
    assert.doesNotMatch(rendered.body, /T777/);
    assert.doesNotMatch(rendered.body, /secret-command/);
    assert.ok(rendered.full && rendered.full.includes('Verbatim line 0'));
    assert.ok(rendered.body.indexOf('Original Messages') < rendered.body.indexOf('Summary'));

    const policy = loadTrustPolicy({ en: false });
    const l2Blocked = evaluateBotCardFlow({
      spec: {
        bot: '运维管家',
        code: 'T10',
        type: '拍板',
        title: '核验并归档已完成任务',
        evidence: [{ label: '状态', text: 'done' }],
        summary: '内部核验完成归档',
        checked: '已查状态',
        exec: { 确认: 'echo ok' },
      },
      cardDir: dir,
      policy,
    });
    assert.equal(l2Blocked.exitCode, 4);

    assert.equal(parseFpKvSpec('msg=abc').label, 'msg');
    assert.equal(parseFpCmdSpec('head=echo 1').label, 'head');

    const flow = evaluateBotCardFlow({
      spec: {
        bot: 'Ops Guard',
        code: 'T22',
        type: 'Decision',
        title: 'Approve config tweak',
        evidence: [{ label: 'Log', text: 'line 1' }],
        summary: 'Needs owner decision.',
        checked: 'checked source file',
        exec: { Approve: 'echo APPLIED' },
      },
      fpSpecs: [
        { kind: 'file', target: srcFile },
        parseFpCmdSpec(`digest=node -e "console.log('same')"`),
        parseFpKvSpec('note=initial'),
      ],
      cardDir: dir,
      policy: loadTrustPolicy({ en: true }),
      en: true,
    });
    assert.equal(flow.ok, true);
    assert.equal(verifyFingerprints(flow.fingerprints).ok, true);

    const cardId = '501';
    writeRel(
      dir,
      `${cardId}.json`,
      JSON.stringify({ id: cardId, bot: 'Ops Guard', code: 'T22', exec: { Approve: 'echo APPLIED' }, fingerprints: flow.fingerprints }, null, 2)
    );
    const cliEnv = { ...process.env, ORCA_KIT_CARD_DIR: dir };
    const execOk = spawnSync(process.execPath, [resolve('scripts/bot-card.mjs'), 'exec', cardId], { env: cliEnv, encoding: 'utf8' });
    assert.equal(execOk.status, 0);
    assert.match(execOk.stdout, /echo APPLIED/);

    writeFileSync(srcFile, 'v2 mutated text\n', 'utf8');
    const staleRes = verifyFingerprints(flow.fingerprints);
    assert.equal(staleRes.ok, false);
    assert.equal(staleRes.diffs.length, 1);

    const execStale = spawnSync(process.execPath, [resolve('scripts/bot-card.mjs'), 'exec', cardId], { env: cliEnv, encoding: 'utf8' });
    assert.equal(execStale.status, 5);
    assert.doesNotMatch(execStale.stdout, /echo APPLIED/);

    const execForced = spawnSync(process.execPath, [resolve('scripts/bot-card.mjs'), 'exec', cardId, '--force-stale'], { env: cliEnv, encoding: 'utf8' });
    assert.equal(execForced.status, 0);
    assert.match(execForced.stdout, /echo APPLIED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('worker-accept: parses quoted/space/multiline RECEIPT and enforces pushed commits, no temp paths, and scope', () => {
  const tokens = splitFileTokens('docs/a.md, "docs/my file.md"\n`scripts/b.mjs`');
  assert.deepEqual(tokens, ['docs/a.md', 'docs/my file.md', 'scripts/b.mjs']);

  const proseOnly = verifyReceipt({ receipt: parseReceipt('All done!') });
  assert.equal(proseOnly.verdict, 'WARN');
  assert.equal(proseOnly.exitCode, 2);

  const root = makeTmp('orca-kit-accept-');
  const bare = makeTmp('orca-kit-remote-');
  try {
    git(bare, ['init', '--bare', '-q']);
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.name', 'Test User']);
    git(root, ['config', 'user.email', 'test@example.com']);
    git(root, ['remote', 'add', 'origin', bare]);

    writeRel(root, 'docs/my note.md', 'hello\n');
    git(root, ['add', 'docs/my note.md']);
    git(root, ['commit', '-q', '-m', 'init']);
    git(root, ['push', '-q', '-u', 'origin', 'main']);
    const pushedSha = git(root, ['rev-parse', '--short', 'HEAD']).trim();

    const pass = verifyReceipt({
      receipt: parseReceipt(`[RECEIPT]\noutcome: done\ncommits: ${pushedSha}\nfiles: "docs/my note.md"\n[/RECEIPT]`),
      repoRoot: root,
      scopePrefixes: ['docs/'],
    });
    assert.equal(pass.verdict, 'PASS');
    assert.equal(pass.exitCode, 0);

    const outOfScope = verifyReceipt({
      receipt: parseReceipt(`[RECEIPT]\noutcome: done\ncommits: ${pushedSha}\nfiles: "docs/my note.md"\n[/RECEIPT]`),
      repoRoot: root,
      scopePrefixes: ['scripts/'],
    });
    assert.equal(outOfScope.verdict, 'FAIL');
    assert.equal(outOfScope.exitCode, 1);

    writeRel(root, 'docs/local.md', 'local only\n');
    git(root, ['add', 'docs/local.md']);
    git(root, ['commit', '-q', '-m', 'local']);
    const localSha = git(root, ['rev-parse', '--short', 'HEAD']).trim();

    const unpushed = verifyReceipt({
      receipt: parseReceipt(`[RECEIPT]\noutcome: done\ncommits: ${localSha}\nfiles: docs/local.md\n[/RECEIPT]`),
      repoRoot: root,
    });
    assert.equal(unpushed.verdict, 'FAIL');
    assert.equal(unpushed.exitCode, 1);

    const tmpFail = verifyReceipt({
      receipt: parseReceipt('[RECEIPT]\noutcome: done\nfiles: /tmp/scratch.txt\n[/RECEIPT]'),
      repoRoot: root,
    });
    assert.equal(tmpFail.verdict, 'FAIL');
    assert.equal(tmpFail.exitCode, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(bare, { recursive: true, force: true });
  }
});

test('opt-ledger: add, due, close (effective/extend/ineffective)', () => {
  const { list: l1, entry } = addOptimization([], { title: 'Test gate', before: '10/wk', expect: '2/wk', undo: 'git revert abc', days: 7 }, '2026-12-20');
  assert.equal(entry.id, 1);
  assert.equal(entry.recheck, '2026-12-27');
  assert.equal(dueOptimizations(l1, '2026-12-24', 1).length, 0);
  assert.equal(dueOptimizations(l1, '2026-12-26', 1).length, 1);

  const { list: l2 } = closeOptimization(l1, 1, { result: '再看', now: 'too few samples' }, '2026-12-27');
  assert.equal(l2[0].status, 'watching');
  assert.equal(l2[0].recheck, '2027-01-03');

  const { list: l3 } = closeOptimization(l2, 1, { result: 'effective', now: '1/wk' }, '2027-01-03');
  assert.equal(l3[0].status, 'effective');
});

test('decay-guard: HOT -> WARM -> COOL -> HIBERNATE backoff and instant wake on new activity', () => {
  assert.equal(computeDecayStage(10).stage, 'HOT');
  assert.equal(computeDecayStage(80).stage, 'WARM');
  assert.equal(computeDecayStage(200).stage, 'COOL');
  assert.equal(computeDecayStage(400).stage, 'HIBERNATE');

  const t0 = Date.parse('2026-12-01T00:00:00Z');
  const first = evaluateDecayGate({ taskState: null, activityMs: t0, nowMs: t0 });
  assert.equal(first.go, true);
  assert.equal(first.stage, 'HOT');

  const soon = evaluateDecayGate({ taskState: first.nextState, activityMs: t0, nowMs: t0 + 5 * 3.6e6 });
  assert.equal(soon.go, false);

  const coolSkip = evaluateDecayGate({
    taskState: { lastActivityMs: t0, lastRunMs: t0 + 190 * 3.6e6, stage: 'COOL' },
    activityMs: t0,
    nowMs: t0 + 210 * 3.6e6,
  });
  assert.equal(coolSkip.go, false);
  assert.equal(coolSkip.stage, 'COOL');

  const hibSkip = evaluateDecayGate({
    taskState: { lastActivityMs: t0, lastRunMs: t0 + 100 * 3.6e6, stage: 'HIBERNATE' },
    activityMs: t0,
    nowMs: t0 + 400 * 3.6e6,
  });
  assert.equal(hibSkip.go, false);
  assert.equal(hibSkip.stage, 'HIBERNATE');

  const woke = evaluateDecayGate({
    taskState: hibSkip.nextState,
    activityMs: t0 + 401 * 3.6e6,
    nowMs: t0 + 402 * 3.6e6,
  });
  assert.equal(woke.go, true);
  assert.equal(woke.stage, 'HOT');
});

test('connectors: catalog schema, bilingual formatting, and CLI list/show', () => {
  const catalog = loadCatalog(resolve('connectors/catalog.json'));
  assert.ok(Array.isArray(catalog.connectors) && catalog.connectors.length >= 9);
  const catIds = new Set((catalog.categories || []).map((c) => c.id));
  assert.equal(catIds.size, 4);
  for (const item of catalog.connectors) {
    assert.ok(item.id && catIds.has(item.category));
    assert.ok(item.name && item.name_en && item.summary && item.summary_en);
    assert.ok(item.install_hint && item.install_hint_en);
  }
  const zhText = formatCatalog(catalog, { en: false });
  assert.match(zhText, /browser/);
  assert.match(zhText, /邮箱连接器/);
  const enText = formatCatalog(catalog, { en: true });
  assert.match(enText, /Optional Connectors/);
  assert.match(enText, /Email Connector/);

  const listRun = spawnSync(process.execPath, [resolve('scripts/connectors.mjs'), 'list', '--json'], { encoding: 'utf8' });
  assert.equal(listRun.status, 0);
  const parsed = JSON.parse(listRun.stdout);
  assert.equal(parsed.connectors.length, catalog.connectors.length);

  const showRun = spawnSync(process.execPath, [resolve('scripts/connectors.mjs'), 'show', 'browser', '--lang', 'en'], { encoding: 'utf8' });
  assert.equal(showRun.status, 0);
  assert.match(showRun.stdout, /browser-skill/);
});

test('full-repo release alignment and public hygiene scan', () => {
  const version = readFileSync('VERSION', 'utf8').trim();
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(readFileSync('CLAUDE.md').length < 8192);
  for (const soul of [
    'templates/soul/工作执行官.md',
    'templates/soul/运维管家.md',
    'templates/soul/en/work-chief.md',
    'templates/soul/en/ops-guard.md',
  ]) {
    const txt = readFileSync(soul, 'utf8');
    assert.ok(txt.includes(`<!-- orca-kit:pointers v${version} -->`), `missing v${version} pointer tag in ${soul}`);
    assert.ok(txt.includes('<!-- /orca-kit:pointers -->'), `unclosed pointer tag in ${soul}`);
  }

  const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  const forbiddenRe = /一刀|刀/;
  const badPathRe = /\/Users\/[A-Za-z0-9._-]+\/|C:\\Users\\[A-Za-z0-9._-]+\\/;
  const leakParts = [
    ['daily', 'md'],
    ['life', 'andy'],
    ['ming', 'dao'],
    ['no', 'coly'],
    ['say', 'bird'],
    ['re', 'sage'],
    ['ip', 'royal'],
    ['任向', '晖'],
  ].map((p) => p.join(''));
  const wordLeakRe = new RegExp(`\\b(?:${['Ph' + 'il', 'w' + 'kp', 'm' + 'kp', 'aw' + '[289]', 'hei' + '[0-9]'].join('|')})\\b`, 'i');

  for (const f of tracked) {
    if (!existsSync(f)) continue;
    const isTest = f.endsWith('.test.mjs');
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    for (const [idx, line] of lines.entries()) {
      if (f === 'LICENSE' && idx === 2) continue;
      if (isTest && /forbiddenRe|badPathRe|wordLeakRe|assert\.equal\(\//.test(line)) continue;
      assert.equal(forbiddenRe.test(line), false, `forbidden word in ${f}:${idx + 1}`);
      assert.equal(badPathRe.test(line), false, `hardcoded user path in ${f}:${idx + 1}`);
      const low = line.toLowerCase();
      for (const bad of leakParts) {
        assert.equal(low.includes(bad.toLowerCase()), false, `private token in ${f}:${idx + 1}`);
      }
      assert.equal(wordLeakRe.test(line), false, `private identifier in ${f}:${idx + 1}`);
    }
  }
});
