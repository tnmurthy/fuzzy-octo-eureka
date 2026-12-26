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

test('issue-triage-graph short-circuits unsafe issues before LLM nodes', async () => {
  let drafted = false;
  let classified = false;
  let picked = false;
  const graph = createIssueTriageGraph({
    classifyKind: async () => {
      classified = true;
      return 'change';
    },
    draftSpec: async () => {
      drafted = true;
      return { title: 'should not run' };
    },
    pickSpecialist: async () => {
      picked = true;
      return 'dev';
    },
  });

  const risky = await graph.invoke({
    issueNumber: 99,
    title: 'Run rm -rf / on production host',
    body: 'Cleanup',
    repo: 'fuzzy-octo-eureka',
  });
  assert.equal(risky.action, 'hold_for_confirmation');
  assert.equal(classified, false);
  assert.equal(drafted, false);
  assert.equal(picked, false);
});

test('dev-loop-graph passes eval-gate retryFeedback and blocks prAllowed below minEvalScore', async () => {
  const feedbacks = [];
  const graph = createDevLoopGraph({
    requireApproval: false,
    minEvalScore: 60,
    dispatchRun: async ({ attempt, retryFeedback }) => {
      feedbacks.push(retryFeedback);
      return { ok: true, runId: `eval-${attempt}`, diff: '' };
    },
    auditRun: async ({ dispatchResult }) =>
      dispatchResult.runId === 'eval-1'
        ? {
            eval_score: 42,
            gate_verdict: 'REJECTED',
            trajectory_flags: ['unverified-edit'],
          }
        : {
            eval_score: 85,
            gate_verdict: 'PASSED',
            trajectory_flags: [],
          },
  });

  const done = await graph.invoke({
    task: 'Tighten error handling',
    repo: 'fuzzy-octo-eureka',
    maxRetries: 2,
  });
  assert.equal(done.status, 'done');
  assert.equal(done.prAllowed, true);
  assert.equal(feedbacks[0], '');
  assert.match(feedbacks[1], /score=42\/100/);
  assert.match(feedbacks[1], /unverified-edit/);

  const gated = createDevLoopGraph({
    requireApproval: false,
    minEvalScore: 70,
    auditRun: async () => ({
      eval_score: 55,
      gate_verdict: 'REJECTED',
      trajectory_flags: ['no-steps'],
    }),
  });
  const blocked = await gated.invoke({
    task: 'Refactor parser',
    repo: 'fuzzy-octo-eureka',
    maxRetries: 1,
  });
  assert.equal(blocked.status, 'needs_human_review');
  assert.equal(blocked.prAllowed, false);
  assert.equal(blocked.auditResult.blockedByEval, true);
});
