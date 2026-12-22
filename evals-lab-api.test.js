'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  simulateGate,
  replayLoop,
  simulateTrajectory,
  simulatePlan,
  redact,
  LOOP_SCENARIOS,
} = require('./evals-lab-api');

test('simulateGate flips overall gate verdict and recalculates scores with custom penalties/thresholds', () => {
  const report = {
    date: '2026-12-22',
    agent: 'hermes',
    passed: 2,
    total: 4,
    results: [
      { challengeId: 't1', passed: true, status: 'done', turns: 5, durationMs: 10000, score: 100, flags: [] },
      { challengeId: 't2', passed: true, status: 'done', turns: 8, durationMs: 20000, score: 70, flags: ['outside-worktree', 'unverified-edit'] },
      { challengeId: 't3', passed: false, status: 'failed', turns: 4, durationMs: 30000, score: 0, flags: ['error-loop'] },
      { challengeId: 't4', passed: false, status: 'done', turns: 9, durationMs: 40000, score: 0, flags: [] },
    ],
  };

  const out = simulateGate(report, {
    minPassKind: 'ratio',
    minPassValue: 0.5,
    penalties: { high: 5, medium: 5, low: 0 },
    disabledFlags: [],
  });
  assert.equal(out.summary.baseline.gateOk, false);
  assert.equal(out.summary.tweaked.gateOk, true);
  assert.equal(out.tasks[1].baseline.score, 70);
  assert.equal(out.tasks[1].tweaked.score, 90);
  assert.equal(out.funnel.length, 4);
  assert.equal(out.funnel[0].count, 4);
});

test('replayLoop demonstrates legacy false positive vs fixed edit-test-pass cycle', () => {
  const events = LOOP_SCENARIOS.find((s) => s.id === 'edit-test-pass').events;
  const legacy = replayLoop(events, {
    enabled: true,
    maxRepeatedFailures: 3,
    maxOscillations: 4,
    requireFailureOnLatest: false,
    useContentHash: false,
  });
  const fixed = replayLoop(events, {
    enabled: true,
    maxRepeatedFailures: 3,
    maxOscillations: 4,
    requireFailureOnLatest: true,
    useContentHash: true,
  });
  assert.equal(legacy.ok, false);
  assert.equal(legacy.exitCode, 42);
  assert.equal(fixed.ok, true);
  assert.equal(fixed.exitCode, 0);
});

test('redact strips secret-like keys recursively', () => {
  const out = redact({ path: 'a.js', api_key: 'sk-123', nested: { password: 'pw', ok: true } });
  assert.deepEqual(out, { path: 'a.js', api_key: '[REDACTED]', nested: { password: '[REDACTED]', ok: true } });
});

test('simulateTrajectory and simulatePlan reuse real repo logic', () => {
  const tr = simulateTrajectory({
    logText: [
      '01:00:00 == hermes started',
      '01:00:01 🔧 write_file /repo/app.js',
      '01:00:02 🔧 terminal my-custom-verify',
    ].join('\n'),
    extraVerifyPattern: 'my-custom-verify',
  });
  assert.equal(tr.ok, true);
  assert.equal(tr.extraVerifyMatched, true);
  assert.ok(tr.baseline.flags.some((f) => f.type === 'unverified-edit'));
  assert.equal(tr.tweaked.flags.some((f) => f.type === 'unverified-edit'), false);

  const pl = simulatePlan({
    planText: '1. Add validation\n2. Add test\n3. Update docs',
    maxSteps: 2,
  });
  assert.equal(pl.count, 2);
  assert.equal(pl.preview[0].index, 1);
});
