'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runTaskId, attachRunsToColumns, unlinkedRunsSummary } = require('./task-links');

test('runTaskId reads explicit taskId first and falls back to legacy [id] prefix', () => {
  assert.equal(runTaskId({ taskId: 'T-42', task: '[OTHER] hi' }), 'T-42');
  assert.equal(runTaskId({ task: '[T-7] fix bug' }), 'T-7');
  assert.equal(runTaskId({ task: 'plain task without id' }), null);
});

test('attachRunsToColumns joins child runs, builds summary, and leaves unlinked cards clean', () => {
  const cols = {
    intake: [{ id: 'T-1', task: 'Unstarted' }],
    in_execution: [{ id: 'T-2', task: 'Build API' }],
    human_review: [{ id: 'T-3', task: 'Fix signup' }],
    planning: [], verification: [], done: [],
  };
  const runs = [
    { id: 'r1', taskId: 'T-2', agent: 'hermes', status: 'running', started_at: '2026-12-22T10:05:00Z', task: 'Build API' },
    { id: 'r0', taskId: 'T-2', agent: 'hermes', status: 'done', started_at: '2026-12-22T10:00:00Z', eval_score: 85, gate_verdict: 'PASSED' },
    { id: 'r2', task: '[T-3] Fix signup', agent: 'claude', status: 'done', commits_ahead: 2, eval_score: 92, gate_verdict: 'PASSED', started_at: '2026-12-22T10:02:00Z' },
    { id: 'r3', agent: 'hermes', status: 'failed', task: 'Ask Helper ad-hoc', started_at: '2026-12-22T10:06:00Z' },
  ];

  const enriched = attachRunsToColumns(cols, runs);
  assert.equal(enriched.intake[0].runSummary, undefined);
  assert.deepEqual(
    { total: enriched.in_execution[0].runSummary.total, running: enriched.in_execution[0].runSummary.running, done: enriched.in_execution[0].runSummary.done, suggested: enriched.in_execution[0].runSummary.suggestedColumn },
    { total: 2, running: 1, done: 1, suggested: 'in_execution' }
  );
  assert.equal(enriched.human_review[0].runSummary.latestRunId, 'r2');
  assert.equal(enriched.human_review[0].runSummary.commitsAhead, 2);
  assert.equal(enriched.human_review[0].runSummary.suggestedColumn, 'human_review');

  const unlinked = unlinkedRunsSummary(runs, enriched);
  assert.deepEqual(unlinked.map((r) => r.id), ['r3']);
});

test('projectLiveWorkflows places live runs and pending approvals into the 6 columns and reports orphan stats', () => {
  const { projectLiveWorkflows, orphanStatsOf } = require('./task-links');
  const cols = { intake: [{ id: 'C-1', task: 'Backlog item' }], planning: [], in_execution: [], verification: [], human_review: [], done: [] };
  const runs = [
    { id: 'run-exec', agent: 'hermes', status: 'running', task: 'Working now', started_at: '2026-12-26T10:05:00Z' },
    { id: 'run-fail', agent: 'hermes', status: 'budget_exceeded', budget_exceeded: true, task: 'Hit cap', started_at: '2026-12-26T10:04:00Z' },
    { id: 'run-pr', agent: 'claude', status: 'done', commits_ahead: 2, eval_score: 88, gate_verdict: 'PASSED', task: 'Feature branch', started_at: '2026-12-26T10:03:00Z' },
    { id: 'run-ok', agent: 'hermes', status: 'done', commits_ahead: 0, task: 'Answered question', started_at: '2026-12-26T10:02:00Z' },
    { id: 'run-linked', taskId: 'C-1', agent: 'hermes', status: 'done', task: 'Linked run', started_at: '2026-12-26T10:01:00Z' },
  ];
  const approvals = [{ id: 'ap-12345678', kind: 'eval_gate', runId: 'run-pr', repo: 'app', summary: 'Eval gate held 48/100 < 60' }];

  const projected = projectLiveWorkflows(cols, { runs, approvals, queuedIssues: [{ number: 12, title: 'Fix typo', repo: 'demo' }] });
  assert.equal(projected.intake.length, 2);
  assert.equal(projected.in_execution[0].runId, 'run-exec');
  assert.equal(projected.verification[0].runId, 'run-fail');
  assert.equal(projected.human_review[0].source, 'eval-gate');
  assert.equal(projected.human_review[1].runId, 'run-pr');
  assert.equal(projected.done[0].runId, 'run-ok');
  assert.equal(projected.done.every((c) => c.synthetic), true);

  const stats = orphanStatsOf(runs, cols);
  assert.deepEqual(stats, { totalRuns: 5, linkedRuns: 1, unlinkedRuns: 4, staleRunning: 0 });
});
