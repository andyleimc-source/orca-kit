import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import {
  isBookkeeping,
  parseFrontmatter,
  scanWorkspace,
  stripInlineComment,
  writeStateFiles,
} from '../scripts/due-scan.mjs';
import {
  applyCascade,
  buildGraph,
  planCascade,
} from '../scripts/task-link-cascade.mjs';
import {
  bucketOfTitle,
  evaluateDuplicateItems,
  extractTCodes,
} from '../scripts/bot-item-new.mjs';

const DUE_SCAN = resolve('scripts/due-scan.mjs');

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-q', dir], { timeout: 5000 });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test User'], { timeout: 5000 });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { timeout: 5000 });
}

function commitWithDate(dir, relFiles, message, isoDate) {
  execFileSync('git', ['-C', dir, 'add', '--', ...relFiles], { timeout: 5000 });
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', message], {
    timeout: 5000,
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: isoDate,
      GIT_COMMITTER_DATE: isoDate,
    },
  });
}

function writeFile(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

test('due-scan: stripInlineComment and parseFrontmatter preserve quotes and URL anchors', () => {
  assert.equal(stripInlineComment('2026-12-20 # inline note'), '2026-12-20');
  assert.equal(stripInlineComment('https://example.com/doc#section # trailing'), 'https://example.com/doc#section');
  assert.equal(stripInlineComment('"keep # inside" # drop outside'), '"keep # inside"');
  assert.equal(stripInlineComment('# comment only'), '');

  const fm = parseFrontmatter([
    '---',
    'code: T101',
    'next_at: 2026-12-20 # action check',
    'due: "2026-12-25" # hard deadline',
    'note: "https://example.com/p#sec1"',
    'snooze_count: 3',
    'needs_owner: true',
    '---',
    '# Body',
  ].join('\n'));
  assert.equal(fm.code, 'T101');
  assert.equal(fm.next_at, '2026-12-20');
  assert.equal(fm.due, '2026-12-25');
  assert.equal(fm.note, 'https://example.com/p#sec1');
  assert.equal(fm.snooze_count, '3');
  assert.equal(fm.needs_owner, 'true');
});

test('due-scan: bookkeeping commit skipping, implicit +14d, paused P hard due exemption, snooze escalation, aggregation', () => {
  const dir = makeTempDir('orca-kit-due-');
  try {
    initGitRepo(dir);

    writeFile(
      dir,
      'projects/P01-demo/progress.md',
      [
        '---',
        'code: P01',
        'short: Demo Project',
        'status: active',
        'milestone_due: 2026-12-20',
        '---',
        '# P01 Demo',
      ].join('\n')
    );

    // Implicit +14d task touched 16 days ago with a recent [bookkeeping] commit
    writeFile(
      dir,
      'projects/P01-demo/tasks/T01-implicit/progress.md',
      [
        '---',
        'code: T01',
        'short: Implicit check',
        'status: in-progress',
        'blocked: waiting on vendor',
        '---',
        '# T01',
      ].join('\n')
    );

    // Snooze >= 3 escalation + milestone conflict (due 2026-12-28 > P01 milestone_due 2026-12-20)
    writeFile(
      dir,
      'projects/P01-demo/tasks/T02-snoozed/progress.md',
      [
        '---',
        'code: T02',
        'short: Repeatedly snoozed',
        'status: in-progress',
        'next_at: 2026-12-22',
        'due: 2026-12-28',
        'snooze_count: 3',
        '---',
        '# T02',
      ].join('\n')
    );

    // Paused project: T03 (next_at only) suppressed; T04 (formal hard due) exempted
    writeFile(
      dir,
      'projects/P02-paused/progress.md',
      [
        '---',
        'code: P02',
        'short: Paused Project',
        'status: paused',
        '---',
        '# P02',
      ].join('\n')
    );
    writeFile(
      dir,
      'projects/P02-paused/tasks/T03-muted/progress.md',
      [
        '---',
        'code: T03',
        'short: Should be muted',
        'status: in-progress',
        'next_at: 2026-12-10',
        '---',
        '# T03',
      ].join('\n')
    );
    writeFile(
      dir,
      'projects/P02-paused/tasks/T04-exempt/progress.md',
      [
        '---',
        'code: T04',
        'short: Hard due under paused P',
        'status: in-progress',
        'due: 2026-12-19',
        '---',
        '# T04',
      ].join('\n')
    );

    // Commit old real touch on 2026-12-01
    commitWithDate(
      dir,
      [
        'projects/P01-demo/progress.md',
        'projects/P01-demo/tasks/T01-implicit/progress.md',
        'projects/P01-demo/tasks/T02-snoozed/progress.md',
        'projects/P02-paused/progress.md',
        'projects/P02-paused/tasks/T03-muted/progress.md',
        'projects/P02-paused/tasks/T04-exempt/progress.md',
      ],
      'feat: initial workspace cards',
      '2026-12-01T10:00:00Z'
    );

    // Later bookkeeping commit must be ignored when computing last_real_touch
    writeFile(
      dir,
      'projects/P01-demo/tasks/T01-implicit/progress.md',
      [
        '---',
        'code: T01',
        'short: Implicit check',
        'status: in-progress',
        'blocked: waiting on vendor',
        'note: bookkeeping update',
        '---',
        '# T01',
      ].join('\n')
    );
    commitWithDate(
      dir,
      ['projects/P01-demo/tasks/T01-implicit/progress.md'],
      '[bookkeeping] shift metadata',
      '2026-12-18T10:00:00Z'
    );

    // Also test Chinese [记账] prefix recognition
    assert.equal(isBookkeeping('[记账] 顺延行动日'), true);
    assert.equal(isBookkeeping('[bookkeeping] cascade shift'), true);
    assert.equal(isBookkeeping('feat: real progress'), false);

    const res = scanWorkspace({ root: dir, scope: 'demo', today: '2026-12-19' });
    const t01 = res.tasks.find((t) => t.code === 'T01');
    const t02 = res.tasks.find((t) => t.code === 'T02');
    const t03 = res.tasks.find((t) => t.code === 'T03');
    const t04 = res.tasks.find((t) => t.code === 'T04');
    const p01 = res.projects.find((p) => p.code === 'P01');

    assert.equal(t01.last_real_touch, '2026-12-01');
    assert.equal(t01.time_source, 'implicit_14d');
    assert.equal(t01.effective_check_at, '2026-12-15');

    assert.equal(t02.escalate_to_b, true);
    assert.equal(t02.milestone_conflict, true);

    assert.equal(t03.suppressed_by_paused_project, true);
    assert.equal(res.items.some((i) => i.code === 'T03'), false);

    assert.equal(t04.hard_due_exempt, true);
    const t04Item = res.items.find((i) => i.code === 'T04');
    assert.ok(t04Item);
    assert.equal(t04Item.bucket, 'b');

    assert.equal(p01.active_t_count, 2);
    assert.equal(p01.blocked_count, 1);
    assert.deepEqual(p01.milestone_conflict_tasks, ['T02']);
    assert.equal(p01.earliest_due, '2026-12-28');

    // --write-state creates all 3 schema_version 1 JSON files atomically
    const stateDir = makeTempDir('orca-kit-state-');
    try {
      writeStateFiles(stateDir, res);
      const dueJson = JSON.parse(readFileSync(join(stateDir, 'due-scan-demo.json'), 'utf8'));
      const revJson = JSON.parse(readFileSync(join(stateDir, 'project-reviews.json'), 'utf8'));
      const inboxJson = JSON.parse(readFileSync(join(stateDir, 'reminders-inbox.json'), 'utf8'));
      assert.equal(dueJson.schema_version, 1);
      assert.equal(revJson.schema_version, 1);
      assert.equal(inboxJson.schema_version, 1);
      assert.ok(inboxJson.items.some((x) => x.code === 'T01'));

      // --gate exits 0 when items exist, --shadow logs to gates.log and exits 0
      const gateRun = spawnSync(process.execPath, [DUE_SCAN, '--root', dir, '--scope', 'demo', '--today', '2026-12-19', '--gate', '--state-dir', stateDir], { encoding: 'utf8', timeout: 10000 });
      assert.equal(gateRun.status, 0);
      assert.match(gateRun.stdout, /^go: demo /);

      const shadowRun = spawnSync(process.execPath, [DUE_SCAN, '--root', dir, '--scope', 'demo', '--today', '2026-12-19', '--shadow', '--state-dir', stateDir], { encoding: 'utf8', timeout: 10000 });
      assert.equal(shadowRun.status, 0);
      assert.ok(existsSync(join(stateDir, 'gates.log')));
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('task-link-cascade: explicit + text refs, cycle guard, hard due conflict block, apply --commit', () => {
  const dir = makeTempDir('orca-kit-cascade-');
  try {
    initGitRepo(dir);

    writeFile(
      dir,
      'projects/P01-demo/progress.md',
      ['---', 'code: P01', 'status: active', 'milestone_due: 2026-12-30', '---', '# P01'].join('\n')
    );
    writeFile(
      dir,
      'projects/P01-demo/tasks/T10-origin/progress.md',
      ['---', 'code: T10', 'status: in-progress', 'next_at: 2026-12-10', 'relates: T11, T12', '---', 'Also see T13 in body.'].join('\n')
    );
    // Cycle back to T10 + safe shift
    writeFile(
      dir,
      'projects/P01-demo/tasks/T11-safe/progress.md',
      ['---', 'code: T11', 'status: in-progress', 'next_at: 2026-12-12', 'relates: T10', '---', '# T11'].join('\n')
    );
    // Hard due conflict: 2026-12-18 + 5d = 2026-12-23 > due 2026-12-20
    writeFile(
      dir,
      'projects/P01-demo/tasks/T12-conflict/progress.md',
      ['---', 'code: T12', 'status: in-progress', 'next_at: 2026-12-18', 'due: 2026-12-20', '---', '# T12'].join('\n')
    );
    // Text-only reference
    writeFile(
      dir,
      'projects/P01-demo/tasks/T13-text/progress.md',
      ['---', 'code: T13', 'status: in-progress', 'next_at: 2026-12-15', '---', '# T13'].join('\n')
    );

    commitWithDate(
      dir,
      [
        'projects/P01-demo/progress.md',
        'projects/P01-demo/tasks/T10-origin/progress.md',
        'projects/P01-demo/tasks/T11-safe/progress.md',
        'projects/P01-demo/tasks/T12-conflict/progress.md',
        'projects/P01-demo/tasks/T13-text/progress.md',
      ],
      'feat: seed cascade repo',
      '2026-12-01T10:00:00Z'
    );

    const g = buildGraph(dir);
    assert.ok(g.edges.some((e) => e.from === 'T10' && e.to === 'T11' && e.source === 'explicit'));
    assert.ok(g.edges.some((e) => e.from === 'T10' && e.to === 'T13' && e.source === 'text'));

    const plan = planCascade({ root: dir, code: 'T10', shiftDays: 5, maxDepth: 2 });
    assert.deepEqual(plan.auto_updates.map((u) => u.code), ['T11']);
    assert.deepEqual(plan.hard_due_conflicts.map((c) => c.code), ['T12']);
    assert.deepEqual(plan.manual_review.map((m) => m.code), ['T13']);

    const applied = applyCascade({ root: dir, code: 'T10', shiftDays: 5, maxDepth: 2, commit: true, commitPrefix: '[bookkeeping]' });
    assert.equal(applied.committed, true);
    assert.equal(applied.applied.length, 1);
    assert.equal(applied.applied[0].code, 'T11');

    const t11After = readFileSync(join(dir, 'projects/P01-demo/tasks/T11-safe/progress.md'), 'utf8');
    const t12After = readFileSync(join(dir, 'projects/P01-demo/tasks/T12-conflict/progress.md'), 'utf8');
    assert.match(t11After, /next_at: 2026-12-17/);
    assert.match(t12After, /due: 2026-12-20/);
    assert.match(t12After, /next_at: 2026-12-18/);

    const lastCommit = execFileSync('git', ['-C', dir, 'log', '-1', '--format=%s'], { encoding: 'utf8', timeout: 5000 }).trim();
    assert.match(lastCommit, /^\[bookkeeping\] cascade T10 \+5d \(T11\)$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bot-item-new: 2/3/4-digit T codes, reminder bucket separation, cross-Bot non-blocking', () => {
  assert.deepEqual([...extractTCodes('T12 follow up T104 and T1001')], ['T12', 'T104', 'T1001']);
  assert.equal(bucketOfTitle('[提醒] T104 到期检查'), 'remind');
  assert.equal(bucketOfTitle('[Reminder] T104 due soon'), 'remind');
  assert.equal(bucketOfTitle('T104 next action pending'), 'work');

  const existing = [
    { bot: 'Work Chief', number: 10, status: 'open', title: '[Reminder] T104 check deadline' },
    { bot: 'Ops Guard', number: 11, status: 'open', title: 'T104 audit runner config' },
  ];

  // Work bucket item for T104 must NOT be blocked by [Reminder] bucket OR by Ops Guard
  const r1 = evaluateDuplicateItems({ bot: 'Work Chief', title: 'T104 next action: confirm draft', items: existing });
  assert.equal(r1.allowed, true);
  assert.equal(r1.exitCode, 0);
  assert.equal(r1.sameBotHits.length, 0);
  assert.equal(r1.otherBotHits.length, 1);

  // Same Bot + same bucket must exit 3 unless --force
  const r2 = evaluateDuplicateItems({ bot: 'Work Chief', title: '[提醒] T104 再次提醒', items: existing });
  assert.equal(r2.allowed, false);
  assert.equal(r2.exitCode, 3);
  assert.equal(r2.sameBotHits.length, 1);

  const r3 = evaluateDuplicateItems({ bot: 'Work Chief', title: '[提醒] T104 再次提醒', items: existing, force: true });
  assert.equal(r3.allowed, true);
  assert.equal(r3.exitCode, 0);
});
