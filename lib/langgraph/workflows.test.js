'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Command } = require('@langchain/langgraph');
const { NodeSqliteSaver } = require('./sqlite-checkpointer');
const { createDevLoopGraph } = require('./dev-loop-graph');
const { createIssueTriageGraph } = require('./issue-triage-graph');

test('dev-loop-graph pauses at HITL review, resumes on approval, retries up to maxRetries', async () => {
  const checkpointer = new NodeSqliteSaver(':memory:');
  let dispatchCalls = 0;

  const graph = createDevLoopGraph({
    checkpointer,
    generateSpec: async ({ task }) => ({ title: `Spec: ${task}` }),
    dispatchRun: async ({ attempt }) => {
      dispatchCalls++;
      return { ok: true, runId: `run-${attempt}`, diff: `diff-${attempt}` };
    },
    auditRun: async ({ dispatchResult }) =>
      dispatchResult.runId === 'run-2'
        ? { passed: true, verdict: 'approve' }
        : { passed: false, verdict: 'request_changes' },
  });

  const config = { configurable: { thread_id: 'dev-loop-1' } };
  const paused = await graph.invoke(
    { task: 'Add caching header', repo: 'fuzzy-octo-eureka', maxRetries: 2 },
    config
  );
  assert.ok(paused.__interrupt__, 'expected HITL interrupt');
  assert.equal(dispatchCalls, 0);

  const done = await graph.invoke(
    new Command({ resume: { approved: true, note: 'LGTM' } }),
    config
  );
  assert.equal(done.status, 'done');
  assert.equal(done.attempt, 2);
  assert.equal(dispatchCalls, 2);
});

test('dev-loop-graph blocks unsafe tasks before HITL review or dispatch', async () => {
  let dispatched = false;
  const graph = createDevLoopGraph({
    requireApproval: false,
    dispatchRun: async () => {
      dispatched = true;
      return { ok: true };
    },
  });
  const res = await graph.invoke({ task: 'Run rm -rf / on server', repo: 'fuzzy-octo-eureka' });
  assert.equal(res.status, 'blocked');
  assert.equal(dispatched, false);
});

test('issue-triage-graph holds risky issues and routes answer/document/change cleanly', async () => {
  const graph = createIssueTriageGraph({
    pickSpecialist: async () => 'security-reviewer',
  });

  const risky = await graph.invoke({
    issueNumber: 10,
    title: 'Reset repo with git reset --hard HEAD~5',
    body: 'Clean up commits',
    repo: 'fuzzy-octo-eureka',
  });
  assert.equal(risky.action, 'hold_for_confirmation');
  assert.deepEqual(risky.labelsToAdd, ['agent:needs-confirm']);

  const question = await graph.invoke({
    issueNumber: 11,
    title: 'How does ReBAC work in this project?',
    body: 'Please explain',
    repo: 'fuzzy-octo-eureka',
  });
  assert.equal(question.action, 'reply_only');
  assert.equal(question.spec, null);

  const change = await graph.invoke({
    issueNumber: 12,
    title: 'Fix login redirect bug',
    body: 'Handle missing redirect query param',
    repo: 'fuzzy-octo-eureka',
  });
  assert.equal(change.action, 'ready_to_dispatch');
  assert.equal(change.specialist, 'security-reviewer');
  assert.ok(change.labelsToAdd.includes('agent:ready'));
});
