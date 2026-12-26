// node --test orchestration/eval-gate.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { evaluateRun, gateDecision } = require('./eval-gate');

test('eval-gate: clean edit with verification and test file scores >= 80 PASSED', () => {
  const logText = [
    '12:00:01 🔧 Read /repo/src/auth.js',
    '12:00:02 🔧 Edit /repo/src/auth.js',
    '12:00:03 🔧 Edit /repo/src/auth.test.js',
    '12:00:04 🔧 Bash npm test',
  ].join('\n');

  const res = evaluateRun({
    logText,
    worktree: '/repo',
    exitCode: 0,
    status: 'done',
    agent: 'claude',
    diffText: '+function ok() { return true; }\n',
    touchedFiles: ['src/auth.js', 'src/auth.test.js'],
  });

  assert.equal(res.trajectory_ok, true);
  assert.deepEqual(res.trajectory_flags, []);
  assert.equal(res.gate_verdict, 'PASSED');
  assert.ok(res.eval_score >= 80, `expected >= 80, got ${res.eval_score}`);
});

test('eval-gate: unverified edit lowers score and marks trajectory_ok=false', () => {
  const logText = [
    '12:00:01 🔧 Edit /repo/src/auth.js',
  ].join('\n');

  const res = evaluateRun({
    logText,
    worktree: '/repo',
    exitCode: 0,
    status: 'done',
    agent: 'hermes',
    diffText: '+const x = 1;\n',
    touchedFiles: ['src/auth.js'],
  });

  assert.equal(res.trajectory_ok, false);
  assert.ok(res.trajectory_flags.includes('unverified-edit'));
  assert.equal(res.gate_verdict, 'REJECTED');
  assert.ok(res.eval_score < 80, `expected < 80, got ${res.eval_score}`);
});

test('eval-gate: failed run caps eval_score below 50 and rejects', () => {
  const logText = [
    '12:00:01 🔧 Bash npm test',
    '12:00:02    ↳ error: failed',
  ].join('\n');

  const res = evaluateRun({
    logText,
    worktree: '/repo',
    exitCode: 1,
    status: 'failed',
    agent: 'hermes',
    diffText: '',
    touchedFiles: [],
  });

  assert.equal(res.gate_verdict, 'REJECTED');
  assert.ok(res.eval_score <= 49, `expected <= 49, got ${res.eval_score}`);
});

test('eval-gate: CLI writes eval.json and outputs compact JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egate-'));
  const logFile = path.join(dir, 'run-1.log');
  const outFile = path.join(dir, 'run-1.eval.json');
  fs.writeFileSync(logFile, '12:00:01 🔧 Read a.js\n');

  const r = spawnSync(process.execPath, [
    path.join(__dirname, 'eval-gate.js'),
    '--log', logFile,
    '--exit', '0',
    '--status', 'done',
    '--agent', 'claude',
    '--trace-id', 'trace-abc-123',
    '--out', outFile,
  ], { encoding: 'utf8' });

  assert.equal(r.status, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  const saved = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  assert.equal(parsed.eval_score, saved.eval_score);
  assert.equal(parsed.trace_id, 'trace-abc-123');
  assert.equal(saved.trace_id, 'trace-abc-123');
  assert.equal(saved.trajectory_ok, true);
});

test('gateDecision enforces tier-aware Phase B policy across modes', () => {
  assert.equal(gateDecision({ level: 'review', evalScore: 10, minEvalScore: 80, mode: 'block' }).action, 'shadow');
  assert.equal(gateDecision({ level: 'readonly', evalScore: 10, minEvalScore: 80, mode: 'approval' }).blocked, false);
  assert.equal(gateDecision({ level: 'auto', evalScore: 75, minEvalScore: 60, mode: 'block' }).action, 'allow');
  assert.equal(gateDecision({ level: 'auto', evalScore: 55, minEvalScore: 60, mode: 'flag' }).blocked, false);
  assert.equal(gateDecision({ level: 'auto', evalScore: 55, minEvalScore: 60, mode: 'flag' }).action, 'flag');
  assert.equal(gateDecision({ level: 'auto', evalScore: 55, minEvalScore: 60, mode: 'approval' }).action, 'needs_approval');
  assert.equal(gateDecision({ level: 'auto', evalScore: 55, minEvalScore: 60, mode: 'approval' }).blocked, true);
  assert.equal(gateDecision({ level: 'auto', evalScore: 55, minEvalScore: 60, mode: 'block' }).action, 'block');
});
