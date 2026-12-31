import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import {
  computeContentBinding,
  evaluateBotCardFlow,
  lintCardSpec,
  renderCard,
  verifyContentBinding,
} from '../scripts/bot-card.mjs';
import {
  evaluateDuplicateItems,
  extractBasePCodes,
  extractPSubCodes,
} from '../scripts/bot-item-new.mjs';
import { loadCatalog } from '../scripts/connectors.mjs';
import {
  buildDutyFingerprint,
  evaluateReconcileDecision,
} from '../scripts/gates.mjs';
import {
  reconcileAction,
  reconcileWithProbe,
  runIdempotentAction,
} from '../scripts/outbound-guard.mjs';
import {
  listAnomalies,
  mergeRuns,
  readRawEntries,
  recordFootprint,
  summarizeRearview,
} from '../scripts/rearview.mjs';
import {
  BLOCK_EXIT_CODE,
  formatFindings,
  scanText,
} from '../scripts/secret-guard.mjs';
import { loadTrustPolicy } from '../scripts/trust-ladder.mjs';
import {
  evaluateExemption,
  evaluateWipAdmit,
  scanWip,
  setTaskWipPool,
} from '../scripts/wip-guard.mjs';
import {
  checkRepeatStall,
  computeErrorSignature,
  parseCommitTokens,
  parseReceipt,
  recordAcceptHistory,
  selectCommitDiffParent,
  verifyReceipt,
} from '../scripts/worker-accept.mjs';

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

test('secret-guard: detects regex and local secrets, ignores metadata, and never echoes secret values', () => {
  const dir = makeTmp('orca-kit-secret-');
  try {
    const fakeToken = ['sk', 'proj', 'TESTONLYSECRETVALUE9876543210'].join('-');
    const localVal = ['SUPER', 'SECRET', 'VALUE', 'LOCAL', '12345'].join('_');
    const envPath = writeRel(
      dir,
      'app.env',
      [
        `API_TOKEN="${localVal}"`,
        'CONTACT_EMAIL="notsecret@example.com"',
        'SHORT_SECRET="tiny"',
        'SITE_URL="https://example.com/path/here"',
      ].join('\n')
    );
    const txtVal = ['SINGLE', 'FILE', 'TOKEN', 'ABCDEF', '9999'].join('_');
    writeRel(dir, 'single.txt', `${txtVal}\n`);

    const hitRegex = scanText(`export X=${fakeToken}`, { dirs: [] });
    assert.equal(hitRegex.blocked, true);
    assert.equal(hitRegex.findings[0].rule, 'sk_api_key');
    assert.equal(formatFindings(hitRegex.findings).includes(fakeToken), false);

    const hitLocal = scanText(`payload uses ${localVal} and ${txtVal}`, { dirs: [dir] });
    assert.equal(hitLocal.blocked, true);
    const labels = formatFindings(hitLocal.findings);
    assert.match(labels, /env:app\.env:API_TOKEN/);
    assert.match(labels, /file:single\.txt/);
    assert.equal(labels.includes(localVal), false);
    assert.equal(labels.includes(txtVal), false);

    const cleanMeta = scanText('email=notsecret@example.com url=https://example.com/path/here', { dirs: [dir] });
    assert.equal(cleanMeta.ok, true);
    assert.equal(cleanMeta.blocked, false);

    const cliBlocked = spawnSync(process.execPath, [resolve('scripts/secret-guard.mjs'), '--stdin', '--dirs', dir], {
      input: `leak=${localVal}\n`,
      encoding: 'utf8',
    });
    assert.equal(cliBlocked.status, BLOCK_EXIT_CODE);
    assert.equal(cliBlocked.stderr.includes(localVal), false);
    assert.equal(cliBlocked.stdout.includes(localVal), false);
    assert.match(cliBlocked.stderr, /env:app\.env:API_TOKEN/);

    const cliOk = spawnSync(process.execPath, [resolve('scripts/secret-guard.mjs'), '--stdin', '--dirs', dir], {
      input: 'completely clean text\n',
      encoding: 'utf8',
    });
    assert.equal(cliOk.status, 0);
    assert.match(cliOk.stdout, /OK/);
    assert.ok(existsSync(envPath));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('outbound-guard: 4-state lifecycle, idempotent skip, Unknown block exit 4, probe reconcile, secret block exit 6', () => {
  const dir = makeTmp('orca-kit-outbound-');
  const ledgerPath = join(dir, 'action-ledger.json');
  try {
    const fakeKey = ['ghp', '1234567890abcdefghijklmnopqrstuv'].join('_');
    const secBlock = runIdempotentAction({
      actionId: 'msg:sec:1',
      channel: 'email',
      kind: 'email',
      payloadText: `token=${fakeKey}`,
      secretDirs: [],
      ledgerPath,
      sendFn: () => 'should-not-run',
    });
    assert.equal(secBlock.exitCode, 6);
    assert.equal(secBlock.code, 'SECRET_BLOCKED');

    let calls = 0;
    const ok1 = runIdempotentAction({
      actionId: 'msg:demo:1',
      channel: 'email',
      kind: 'email',
      payloadText: 'hello world',
      secretDirs: [],
      ledgerPath,
      sendFn: () => {
        calls++;
        return 'sent-ok';
      },
    });
    assert.equal(ok1.exitCode, 0);
    assert.equal(ok1.stage, 'Confirmed');
    assert.equal(calls, 1);

    const ok2 = runIdempotentAction({
      actionId: 'msg:demo:1',
      channel: 'email',
      kind: 'email',
      payloadText: 'hello world',
      secretDirs: [],
      ledgerPath,
      sendFn: () => {
        calls++;
        return 'duplicate';
      },
    });
    assert.equal(ok2.exitCode, 0);
    assert.equal(ok2.code, 'ALREADY_SENT');
    assert.equal(calls, 1);

    const fail1 = runIdempotentAction({
      actionId: 'msg:demo:2',
      channel: 'webhook',
      kind: 'webhook',
      payloadText: 'notify',
      secretDirs: [],
      ledgerPath,
      sendFn: () => {
        throw new Error('socket timeout');
      },
    });
    assert.equal(fail1.exitCode, 1);
    assert.equal(fail1.stage, 'Unknown');

    const blocked = runIdempotentAction({
      actionId: 'msg:demo:2',
      channel: 'webhook',
      kind: 'webhook',
      payloadText: 'notify',
      secretDirs: [],
      ledgerPath,
      sendFn: () => 'should-not-blind-retry',
    });
    assert.equal(blocked.exitCode, 4);
    assert.equal(blocked.code, 'RECONCILE_REQUIRED');

    const inconclusive = reconcileWithProbe('msg:demo:2', () => ({ outcome: 'unknown', evidence: '503' }), { ledgerPath });
    assert.equal(inconclusive.exitCode, 4);
    assert.equal(inconclusive.code, 'PROBE_INCONCLUSIVE');

    const retried = runIdempotentAction({
      actionId: 'msg:demo:2',
      channel: 'webhook',
      kind: 'webhook',
      payloadText: 'notify',
      reconcileFirst: true,
      probeFn: () => ({ outcome: 'not_sent', evidence: 'remote empty' }),
      secretDirs: [],
      ledgerPath,
      sendFn: () => 'retry-ok',
    });
    assert.equal(retried.exitCode, 0);
    assert.equal(retried.stage, 'Confirmed');

    const recConfirm = reconcileAction('msg:demo:2', { outcome: 'confirmed', evidence: 'already ok', ledgerPath });
    assert.equal(recConfirm.code, 'ALREADY_CONFIRMED');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rearview: closed-vocabulary validation, monotonic failure status, stats and anomalies', () => {
  const dir = makeTmp('orca-kit-rearview-');
  const logPath = join(dir, 'rearview.jsonl');
  try {
    assert.throws(() => recordFootprint({ source: 'free-text', runId: 'r1', chain: ['gate_check'], logPath }));
    assert.throws(() => recordFootprint({ source: 'outbound-guard', runId: 'r1', chain: ['bad_node'], logPath }));
    assert.throws(() => recordFootprint({ source: 'outbound-guard', runId: 'r1', chain: ['secret_check'], status: '!', errorCode: 'RAW_TEXT', logPath }));

    const ts = new Date().toISOString().slice(0, 16);
    recordFootprint({ source: 'outbound-guard', runId: 'run-1', chain: ['secret_check'], status: '!', errorCode: 'SECRET_BLOCKED', at: ts, logPath });
    const afterRetry = recordFootprint({ source: 'outbound-guard', runId: 'run-1', chain: ['outbound_submit'], status: '✓', at: ts, logPath });
    assert.equal(afterRetry.status, '!');
    assert.equal(afterRetry.error_code, 'SECRET_BLOCKED');

    recordFootprint({ source: 'worker-accept', runId: 'run-2', chain: ['accept_verdict'], status: '✓', at: ts, logPath });
    const runs = mergeRuns(readRawEntries(logPath));
    assert.equal(runs.length, 2);
    assert.equal(runs.find((r) => r.run_id === 'run-1').status, '!');

    const stats = summarizeRearview({ logPath, days: 7 });
    assert.equal(stats.total_runs, 2);
    assert.equal(stats.by_status['!'], 1);
    assert.equal(stats.by_status['✓'], 1);

    const anoms = listAnomalies({ logPath, days: 7 });
    assert.equal(anoms.length, 1);
    assert.equal(anoms[0].error_code, 'SECRET_BLOCKED');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bot-card v2: single-ask, checklist & jargon blocks, undo/unverified, content binding exit 5, secret exit 6', () => {
  const dir = makeTmp('orca-kit-card-v2-');
  try {
    const bad = lintCardSpec({
      type: '拍板',
      title: '事项清单（3 项）',
      evidence: [{ label: '冷静池', text: 'verbatim 冷静池 stays allowed here' }],
      summary: '要不要调闸门？',
      asks: [
        { q: '第一问？', options: ['好', '不好'] },
        { q: '第二问？', options: ['逐条挑', '不办'] },
      ],
      checked: 'checked',
      exec: { 好: 'echo 1' },
    }, { en: false });
    assert.ok(bad.some((e) => e.includes('清单卡')));
    assert.ok(bad.some((e) => e.includes('只问一件事')));
    assert.ok(bad.some((e) => e.includes('冷静池')));
    assert.ok(bad.some((e) => e.includes('闸门')));

    const jargonInVerbatimOnly = lintCardSpec({
      type: '拍板',
      title: 'Confirm schedule update',
      evidence: [{ label: 'Source note', text: 'Quote mentions precheck gate and parking pool verbatim' }],
      summary: 'Ask the owner whether to adjust the weekly reminder.',
      undo: 'Switch back in one step if needed.',
      unverified: ['Did not check calendar conflicts on Friday.'],
      asks: [{ q: 'Move the Friday reminder?', options: ['Move it', 'Keep it'] }],
      checked: 'checked calendar',
      exec: { 'Move it': 'echo moved' },
    }, { en: true });
    assert.deepEqual(jargonInVerbatimOnly, []);

    const rendered = renderCard({
      type: 'Decision',
      title: 'Move reminder',
      evidence: [{ label: 'Log', text: 'status text' }],
      summary: 'Summary line.',
      undo: 'Easy to revert.',
      unverified: 'Friday invite not checked.',
    }, { en: true });
    assert.match(rendered.body, /## Unverified Blind Spots/);
    assert.match(rendered.body, /Reversible \/ Undo/);

    const fakeKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const secretBlocked = evaluateBotCardFlow({
      spec: {
        bot: 'Ops Guard',
        code: 'T1',
        type: 'Decision',
        title: 'Test secret',
        evidence: [{ label: 'Log', text: fakeKey }],
        summary: 'Has key',
        checked: 'yes',
        exec: { Approve: 'echo ok' },
      },
      cardDir: dir,
      policy: loadTrustPolicy({ en: true }),
      secretDirs: [],
      en: true,
    });
    assert.equal(secretBlocked.exitCode, 6);
    assert.equal(secretBlocked.stage, 'secret');
    assert.equal(JSON.stringify(secretBlocked).includes(fakeKey), false);

    const spec = {
      type: 'Reply',
      title: 'Confirm Tuesday call',
      reply: { to: 'Client · Email', text: 'Tuesday 10:00 works.' },
      exec: { Send: 'echo send-v1' },
    };
    const binding = computeContentBinding(spec);
    const cardId = '801';
    writeRel(dir, `${cardId}.json`, JSON.stringify({ id: cardId, ...spec, content_binding: binding }, null, 2));

    assert.equal(verifyContentBinding({ ...spec, content_binding: binding }, { expectHash: binding.binding_hash.slice(0, 12) }).ok, true);
    const cliOk = spawnSync(process.execPath, [resolve('scripts/bot-card.mjs'), 'verify', cardId, '--expect-hash', binding.binding_hash.slice(0, 12)], {
      env: { ...process.env, ORCA_KIT_CARD_DIR: dir, ORCA_KIT_SECRET_DIRS: '' },
      encoding: 'utf8',
    });
    assert.equal(cliOk.status, 0);

    // Mutate draft after issue -> exit 5
    writeRel(dir, `${cardId}.json`, JSON.stringify({ id: cardId, ...spec, reply: { to: 'Client · Email', text: 'Tuesday 15:00 works!' }, content_binding: binding }, null, 2));
    const cliTampered = spawnSync(process.execPath, [resolve('scripts/bot-card.mjs'), 'exec', cardId], {
      env: { ...process.env, ORCA_KIT_CARD_DIR: dir, ORCA_KIT_SECRET_DIRS: '' },
      encoding: 'utf8',
    });
    assert.equal(cliTampered.status, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bot-item-new v2: T+who exemption, Pxx-<ID> exact dedup, base Pxx+who Reply dedup', () => {
  assert.deepEqual([...extractPSubCodes('Follow up P43-ACME reply')], ['P43-ACME']);
  assert.deepEqual([...extractBasePCodes('Follow up P43-ACME reply')], ['P43']);

  const items = [
    { bot: 'Work Chief', number: 1, status: 'needs-you', title: 'Reply: Alice T40', who: 'alice', type: 'Reply' },
    { bot: 'Work Chief', number: 2, status: 'needs-you', title: 'Reply: Acme P43-ACME', who: 'acme team', type: 'Reply' },
    { bot: 'Work Chief', number: 3, status: 'needs-you', title: 'Reply: Bob P44', who: 'bob', type: 'Reply' },
  ];

  // Different contact under same T code is exempt
  assert.equal(evaluateDuplicateItems({ bot: 'Work Chief', title: 'Reply: Charlie T40', who: 'charlie', items }).exitCode, 0);
  // Pxx-<ID> matches case-insensitively regardless of who text
  assert.equal(evaluateDuplicateItems({ bot: 'Work Chief', title: 'Reply: Acme P43-acme', who: 'other label', items }).exitCode, 3);
  // Same base Pxx + same who blocks Reply card
  assert.equal(evaluateDuplicateItems({ bot: 'Work Chief', title: 'Reply: Bob follow-up P44', who: 'bob', items }).exitCode, 3);
  // Decision card is not blocked by base Pxx + who Reply rule
  assert.equal(evaluateDuplicateItems({ bot: 'Work Chief', title: 'Decision: Bob budget P44', who: 'bob', items }).exitCode, 0);
});

test('worker-accept v2: commit note cleanup, smart merge parent, base-test guard, shared-main dirty isolation, repeat stall', () => {
  assert.deepEqual(parseCommitTokens('a1b2c3d (docs fix)\ne5f6a7b — added tests'), ['a1b2c3d', 'e5f6a7b']);
  const rec = parseReceipt('[RECEIPT]\noutcome: done\ncommits: a1b2c3d (fix)\nrejected: tried flag X\nunverified: live API\n[/RECEIPT]');
  assert.equal(rec.rejected, 'tried flag X');
  assert.equal(rec.unverified, 'live API');

  const root = makeTmp('orca-kit-accept-v2-');
  const bare = makeTmp('orca-kit-remote-v2-');
  try {
    git(bare, ['init', '--bare', '-q']);
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.name', 'Test User']);
    git(root, ['config', 'user.email', 'test@example.com']);
    git(root, ['remote', 'add', 'origin', bare]);

    writeRel(root, 'src/app.js', 'export const v = 1;\n');
    writeRel(root, 'tests/base.test.js', 'test("base", () => {});\n');
    git(root, ['add', 'src/app.js', 'tests/base.test.js']);
    git(root, ['commit', '-q', '-m', 'base']);
    git(root, ['push', '-q', '-u', 'origin', 'main']);

    // Feature branch edits src/feat.js while main advances src/main-only.js
    git(root, ['checkout', '-q', '-b', 'feat']);
    writeRel(root, 'src/feat.js', 'export const f = 1;\n');
    git(root, ['add', 'src/feat.js']);
    git(root, ['commit', '-q', '-m', 'feat change']);

    git(root, ['checkout', '-q', 'main']);
    writeRel(root, 'src/main-only.js', 'export const m = 1;\n');
    git(root, ['add', 'src/main-only.js']);
    git(root, ['commit', '-q', '-m', 'main change']);
    git(root, ['push', '-q', 'origin', 'main']);

    // Upstream-into-branch merge: p1=feat, p2=main -> should pick p2!
    git(root, ['checkout', '-q', 'feat']);
    git(root, ['merge', '--no-ff', '-q', 'origin/main', '-m', "Merge remote-tracking branch 'origin/main' into feat"]);
    git(root, ['push', '-q', '-u', 'origin', 'feat']);
    const upstreamMergeSha = git(root, ['rev-parse', '--short', 'HEAD']).trim();
    const p2 = git(root, ['rev-parse', `${upstreamMergeSha}^2`]).trim();
    assert.equal(selectCommitDiffParent(root, upstreamMergeSha), p2);

    const mergePass = verifyReceipt({
      receipt: parseReceipt(`[RECEIPT]\noutcome: done\ncommits: ${upstreamMergeSha}\nfiles: src/feat.js\n[/RECEIPT]`),
      repoRoot: root,
      scopePrefixes: ['src/feat.js'],
    });
    assert.equal(mergePass.verdict, 'PASS');

    // Adding a brand new test file (A) is allowed; modifying existing base test (M) fails unless overridden.
    writeRel(root, 'tests/new.test.js', 'test("new", () => {});\n');
    git(root, ['add', 'tests/new.test.js']);
    git(root, ['commit', '-q', '-m', 'add new test']);
    git(root, ['push', '-q', 'origin', 'feat']);
    const newTestSha = git(root, ['rev-parse', '--short', 'HEAD']).trim();
    assert.equal(verifyReceipt({ receipt: parseReceipt(`[RECEIPT]\ncommits: ${newTestSha}\n[/RECEIPT]`), repoRoot: root }).verdict, 'PASS');

    writeRel(root, 'tests/base.test.js', 'test("base weakened", () => {});\n');
    git(root, ['add', 'tests/base.test.js']);
    git(root, ['commit', '-q', '-m', 'edit base test']);
    git(root, ['push', '-q', 'origin', 'feat']);
    const badTestSha = git(root, ['rev-parse', '--short', 'HEAD']).trim();
    const blocked = verifyReceipt({ receipt: parseReceipt(`[RECEIPT]\ncommits: ${badTestSha}\n[/RECEIPT]`), repoRoot: root });
    assert.equal(blocked.verdict, 'FAIL');
    assert.ok(blocked.failures.some((f) => f.includes('[BASE TEST EDITED]')));
    const overridden = verifyReceipt({
      receipt: parseReceipt(`[RECEIPT]\ncommits: ${badTestSha}\n[/RECEIPT]`),
      repoRoot: root,
      allowBaseTestEdit: true,
    });
    assert.equal(overridden.verdict, 'PASS');

    // Shared main dirty file isolation: unrelated dirty file ignored
    writeRel(root, 'unrelated-dirty.txt', 'dirty\n');
    const sharedRes = verifyReceipt({
      receipt: parseReceipt('[RECEIPT]\nfiles: src/feat.js\n[/RECEIPT]'),
      repoRoot: root,
      scopePrefixes: ['src/'],
      checkWorktree: true,
    });
    assert.equal(sharedRes.verdict, 'PASS');
    assert.ok(sharedRes.ignored_shared_main_dirty.includes('unrelated-dirty.txt'));

    // Repeat stall detection
    const histPath = join(root, 'hist.jsonl');
    const sig = computeErrorSignature(blocked.failures);
    recordAcceptHistory({ dispatch: 'd1', verdict: 'FAIL', error_signature: sig }, histPath);
    recordAcceptHistory({ dispatch: 'd2', verdict: 'FAIL', error_signature: sig }, histPath);
    assert.equal(checkRepeatStall(histPath, sig, { threshold: 2 }).stalled, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(bare, { recursive: true, force: true });
  }
});

test('wip-guard v2: exemptions protect park (exit 2) and admit enforces one-in-one-out', () => {
  const dir = makeTmp('orca-kit-wip-v2-');
  try {
    const exemptPath = writeRel(
      dir,
      'projects/P01-core/tasks/T01-keep/progress.md',
      '---\ncode: T01\nshort: Critical fix\nstatus: in-progress\ndue: 2026-12-31\n---\n'
    );
    writeRel(
      dir,
      'projects/P01-core/tasks/T02-normal/progress.md',
      '---\ncode: T02\nshort: Regular chore\nstatus: in-progress\n---\n'
    );
    assert.ok(evaluateExemption({ code: 'T01', due: '2026-12-31', short: 'Critical fix' }, { dueExemptDays: 7 }, '2026-12-28').length > 0);

    const scan = scanWip({ root: dir, maxActive: 2, oneInOneOut: true, dueExemptDays: 7, todayStr: '2026-12-28' });
    assert.equal(scan.one_in_one_out_blocked, true);
    assert.equal(scan.exempt_count, 1);

    const blockNew = evaluateWipAdmit({
      root: dir,
      maxActive: 2,
      oneInOneOut: true,
      dueExemptDays: 7,
      candidate: { code: 'T03', title: 'Nice to have' },
      todayStr: '2026-12-28',
    });
    assert.equal(blockNew.allowed, false);
    assert.equal(blockNew.exitCode, 2);
    assert.equal(blockNew.release_candidates[0].code, 'T02');

    const allowExempt = evaluateWipAdmit({
      root: dir,
      maxActive: 2,
      oneInOneOut: true,
      dueExemptDays: 7,
      exemptCodes: ['T04'],
      candidate: { code: 'T04', title: 'Whitelisted' },
      todayStr: '2026-12-28',
    });
    assert.equal(allowExempt.allowed, true);
    assert.equal(allowExempt.bypass_reason, 'exempt');

    assert.throws(
      () => setTaskWipPool(exemptPath, 'park', 'test', { policy: { dueExemptDays: 7 }, todayStr: '2026-12-28' }),
      /EXEMPT_PROTECTED/
    );
    const forced = setTaskWipPool(exemptPath, 'park', 'owner override', { force: true, policy: { dueExemptDays: 7 }, todayStr: '2026-12-28' });
    assert.equal(forced.changed, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('gates v2: structured duty fingerprint ignores prose edits and cooldown skips task-only churn', () => {
  const secA = [{ '项目': 'P01', '归谁': '工作执行官', '节拍': '工作日 09:00', '每轮做什么': '旧说明文案' }];
  const secB = [{ '项目': 'P01', '归谁': '工作执行官', '节拍': '工作日 09:00', '每轮做什么': '完全重写的规则文案' }];
  const secC = [{ '项目': 'P01', '归谁': '工作执行官', '节拍': '工作日 10:00', '每轮做什么': '旧说明文案' }];
  assert.equal(buildDutyFingerprint(secA), buildDutyFingerprint(secB));
  assert.notEqual(buildDutyFingerprint(secA), buildDutyFingerprint(secC));

  const t0 = Date.parse('2026-12-31T08:00:00Z');
  const skipCooldown = evaluateReconcileDecision({
    plansFp: 'p1',
    tasksFp: 't2',
    oldState: { plans_fp: 'p1', tasks_fp: 't1', ts: t0 },
    nowMs: t0 + 30 * 60_000,
  });
  assert.equal(skipCooldown.go, false);

  const goAfterCooldown = evaluateReconcileDecision({
    plansFp: 'p1',
    tasksFp: 't2',
    oldState: { plans_fp: 'p1', tasks_fp: 't1', ts: t0 },
    nowMs: t0 + 3 * 3600_000,
  });
  assert.equal(goAfterCooldown.go, true);

  const goPlanChange = evaluateReconcileDecision({
    plansFp: 'p2',
    tasksFp: 't1',
    oldState: { plans_fp: 'p1', tasks_fp: 't1', ts: t0 },
    nowMs: t0 + 60_000,
  });
  assert.equal(goPlanChange.go, true);
  assert.equal(goPlanChange.reason, 'plans-changed');
});

test('v0.8 trust-ladder, connectors catalog, and full-repo hygiene alignment', () => {
  const version = readFileSync('VERSION', 'utf8').trim();
  assert.equal(version, '0.8.0');

  const polZh = loadTrustPolicy({ en: false });
  const polEn = loadTrustPolicy({ en: true });
  assert.ok(polZh.rules.some((r) => r.id === 'internal.small_reversible' && r.status === 'active'));
  assert.ok(polEn.rules.some((r) => r.id === 'internal.small_reversible' && r.status === 'active'));

  const catalog = loadCatalog(resolve('connectors/catalog.json'));
  assert.ok(catalog.connectors.length >= 10);
  assert.ok(catalog.connectors.some((c) => c.id === 'meetings'));

  for (const soul of [
    'templates/soul/工作执行官.md',
    'templates/soul/运维管家.md',
    'templates/soul/en/work-chief.md',
    'templates/soul/en/ops-guard.md',
  ]) {
    const txt = readFileSync(soul, 'utf8');
    assert.ok(txt.includes(`<!-- orca-kit:pointers v${version} -->`), `missing v${version} pointer in ${soul}`);
  }

  assert.ok(readFileSync('CLAUDE.md').length < 8192);
});
