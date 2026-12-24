import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { formatWorkerStatus } from '../scripts/workers.mjs';
import { buildScheduleArgs } from '../scripts/install-automations.mjs';

test('workers: formatWorkerStatus handles empty list, ok, warn, stop, and --json', () => {
  const limits = { softMin: 45, hardMin: 90, maxParallel: 4 };

  const emptyZh = formatWorkerStatus([], limits, { en: false, json: false });
  assert.match(emptyZh, /0 \/ 4/);
  const emptyEn = formatWorkerStatus([], limits, { en: true, json: false });
  assert.match(emptyEn, /0 \/ 4/);
  const emptyJson = JSON.parse(formatWorkerStatus([], limits, { json: true }));
  assert.equal(emptyJson.count, 0);
  assert.equal(emptyJson.maxParallel, 4);
  assert.deepEqual(emptyJson.workers, []);

  const workers = [
    { dispatchId: 'd1', bot: '工作执行官', workspace: 'repo::alpha', where: 'alpha', ageMin: 12.2 },
    { dispatchId: 'd2', bot: '工作执行官', workspace: 'repo::beta', where: 'beta', ageMin: 45.0 },
    { dispatchId: 'd3', bot: '运维管家', workspace: 'repo::gamma', where: 'gamma', ageMin: 90.4 },
    { dispatchId: 'd4', bot: '运维管家', workspace: 'repo::delta', where: 'delta', ageMin: null, error: 'missing' },
  ];

  const textZh = formatWorkerStatus(workers, limits, { en: false, json: false });
  assert.match(textZh, /4 \/ 4/);
  assert.match(textZh, /alpha \| 12m \| 正常/);
  assert.match(textZh, /beta \| 45m \| warn（疑似卡住）/);
  assert.match(textZh, /gamma \| 90m \| stop（超限）/);
  assert.match(textZh, /delta \| \? \| 未知/);

  const textEn = formatWorkerStatus(workers, limits, { en: true, json: false });
  assert.match(textEn, /warn \(suspected stall\)/);
  assert.match(textEn, /stop \(over hard limit\)/);

  const parsed = JSON.parse(formatWorkerStatus(workers, limits, { json: true }));
  assert.equal(parsed.count, 4);
  assert.equal(parsed.softMin, 45);
  assert.equal(parsed.hardMin, 90);
  assert.equal(parsed.workers[0].status, 'ok');
  assert.equal(parsed.workers[1].status, 'warn');
  assert.equal(parsed.workers[2].status, 'stop');
  assert.equal(parsed.workers[3].status, 'unknown');
});

test('install-automations: buildScheduleArgs passes optional model and effort only when set', () => {
  const base = { cron: '0 10 * * 1', runsIn: 'new', precheckTimeout: 60 };

  const none = buildScheduleArgs(base, 'hi', { timezone: 'UTC', pre: 'gate' });
  assert.equal(none.includes('--model'), false);
  assert.equal(none.includes('--effort'), false);
  assert.deepEqual(none, [
    '--trigger', '0 10 * * 1',
    '--prompt', 'hi',
    '--runs-in', 'new',
    '--timezone', 'UTC',
    '--precheck', 'gate',
    '--precheck-timeout', '60',
  ]);

  const modelOnly = buildScheduleArgs({ ...base, model: 'single-mid' }, 'hi');
  assert.equal(modelOnly[modelOnly.indexOf('--model') + 1], 'single-mid');
  assert.equal(modelOnly.includes('--effort'), false);

  const both = buildScheduleArgs({ ...base, model: 'single-strong', effort: 'high' }, 'hi');
  assert.equal(both[both.indexOf('--model') + 1], 'single-strong');
  assert.equal(both[both.indexOf('--effort') + 1], 'high');
});

test('templates/soul: pointer blocks are properly closed and match VERSION with v0.6+ guardrails', () => {
  const version = readFileSync('VERSION', 'utf8').trim();
  const files = [
    'templates/soul/工作执行官.md',
    'templates/soul/运维管家.md',
    'templates/soul/en/work-chief.md',
    'templates/soul/en/ops-guard.md',
  ];
  const blockRe = /<!-- orca-kit:pointers v(\d+\.\d+\.\d+) -->([\s\S]*?)<!-- \/orca-kit:pointers -->/;
  for (const f of files) {
    const content = readFileSync(f, 'utf8');
    const m = content.match(blockRe);
    assert.ok(m, `missing closed pointers block in ${f}`);
    assert.equal(m[1], version, `pointer block version mismatch in ${f}`);
    const block = m[2];
    assert.match(block, /workers\.mjs status/);
    assert.match(block, /40/);
    assert.match(block, /15/);
    assert.match(block, /3 句话报备|3-sentence briefing/);
  }
});

test('release alignment: VERSION is valid semver matching pointers, CLAUDE.md < 8KB, and AGENTS/GEMINI point to CLAUDE.md', () => {
  assert.match(readFileSync('VERSION', 'utf8').trim(), /^\d+\.\d+\.\d+$/);
  const claudeBuf = readFileSync('CLAUDE.md');
  assert.ok(claudeBuf.length < 8192, `CLAUDE.md must be < 8KB, got ${claudeBuf.length} bytes`);
  for (const p of ['AGENTS.md', 'GEMINI.md']) {
    const content = readFileSync(p, 'utf8');
    assert.ok(content.includes('CLAUDE.md'), `${p} must point to CLAUDE.md`);
    assert.ok(content.trim().split('\n').length <= 6, `${p} must be a concise pointer (<= 6 lines)`);
  }
});

test('public repo hygiene: no forbidden words or hardcoded user home paths in modified files', () => {
  const files = [
    'VERSION',
    'CHANGELOG.md',
    'AGENTS.md',
    'AGENTS.en.md',
    'README.md',
    'README.en.md',
    'docs/dispatch.md',
    'docs/dispatch.en.md',
    'docs/framework.md',
    'docs/framework.en.md',
    'docs/pitfalls.md',
    'docs/pitfalls.en.md',
    'workspace/RULES.md',
    'workspace/RULES.en.md',
    'templates/automations.json',
    'templates/automations.en.json',
    'templates/soul/工作执行官.md',
    'templates/soul/运维管家.md',
    'templates/soul/en/work-chief.md',
    'templates/soul/en/ops-guard.md',
    'scripts/install-automations.mjs',
    'scripts/workers.mjs',
    'scripts/home-rollover.mjs',
  ];
  const badPathRe = /\/Users\/[A-Za-z0-9._-]+\/|C:\\Users\\[A-Za-z0-9._-]+\\/;
  for (const f of files) {
    const content = readFileSync(f, 'utf8');
    assert.equal(/一刀|刀/.test(content), false, `forbidden word found in ${f}`);
    assert.equal(badPathRe.test(content), false, `hardcoded user home path found in ${f}`);
  }
});
