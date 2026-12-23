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
