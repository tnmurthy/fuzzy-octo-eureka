'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Command } = require('@langchain/langgraph');
const { NodeSqliteSaver } = require('./sqlite-checkpointer');
const { createAskWorkflowGraph, approvePlanViaGraph } = require('./ask-workflow-graph');

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-cp-'));
  return { dir, file: path.join(dir, 'state.db') };
}

test('NodeSqliteSaver persists checkpoints across instances and supports deleteThread', async () => {
  const { dir, file } = tempDb();
  try {
    const s1 = new NodeSqliteSaver(file);
    const graph1 = createAskWorkflowGraph({
      classify: async () => ({ kind: 'change' }),
      runPlan: async () => '1. Edit file\n2. Run test',
      runChange: async (st) => `Done: ${st.instruction || st.request}`,
      checkpointer: s1,
    });
    const cfg = { configurable: { thread_id: 'thread-persist-1' } };
    const paused = await graph1.invoke({ request: 'Add pagination' }, cfg);
    assert.equal(paused.status, 'awaiting_approval');
    assert.equal(paused.__interrupt__[0].value.action, 'approve_plan');
    s1.close();

    const s2 = new NodeSqliteSaver(file);
    const graph2 = createAskWorkflowGraph({
      classify: async () => ({ kind: 'change' }),
      runPlan: async () => 'should not re-run',
      runChange: async (st) => `Done: ${st.instruction || st.request}`,
      checkpointer: s2,
    });
    const resumed = await graph2.invoke(
      new Command({ resume: { approved: true, instruction: 'Keep diff minimal' } }),
      cfg
    );
    assert.equal(resumed.status, 'done');
    assert.equal(resumed.reply, 'Done: Keep diff minimal');
    assert.deepEqual(resumed.recap, { done: ['Done: Keep diff minimal'] });

    await s2.deleteThread('thread-persist-1');
    assert.equal(await s2.getTuple(cfg), undefined);
    s2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ask workflow runs read-only requests directly and stops cleanly on rejected plans', async () => {
  let changeCalls = 0;
  const graph = createAskWorkflowGraph({
    runChange: async () => {
      changeCalls += 1;
      return 'changed';
    },
  });

  const ro = await graph.invoke(
    { request: 'Explain how auth works' },
    { configurable: { thread_id: 'ro-1' } }
  );
  assert.equal(ro.kind, 'answer');
  assert.equal(ro.status, 'done');
  assert.match(ro.reply, /\[readonly:answer\]/);
  assert.equal(changeCalls, 0);

  const rejectCfg = { configurable: { thread_id: 'chg-reject-1' } };
  const paused = await graph.invoke({ request: 'Fix header alignment' }, rejectCfg);
  assert.equal(paused.status, 'awaiting_approval');
  const rejected = await graph.invoke(new Command({ resume: { approved: false } }), rejectCfg);
  assert.equal(rejected.status, 'cancelled');
  assert.equal(changeCalls, 0);
});

test('approvePlanViaGraph seeds a pre-existing plan thread and executes runChange once', async () => {
  const { dir, file } = tempDb();
  try {
    let runs = 0;
    const saver = new NodeSqliteSaver(file);
    const graph = createAskWorkflowGraph({
      checkpointer: saver,
      runChange: async (st) => {
        runs += 1;
        return `Ran: ${st.instruction}`;
      },
    });
    const out = await approvePlanViaGraph({
      graph,
      threadId: 'legacy-plan-1',
      request: 'Fix spacing',
      planText: '1. Adjust CSS',
      instruction: 'Go ahead with the plan.',
    });
    assert.equal(runs, 1);
    assert.equal(out.status, 'done');
    assert.equal(out.reply, 'Ran: Go ahead with the plan.');
    saver.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
