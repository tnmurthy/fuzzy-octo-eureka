'use strict';
// lib/langgraph/dev-loop-graph.js - LangGraph.js end-to-end dev workflow:
//   spec -> safety_gate -> (blocked -> END | hitl_review interrupt() -> dispatch -> diff_audit -> retry/END)
//
// Persistent across restarts when given a NodeSqliteSaver checkpointer.
// Uses injected hooks for spec generation, dispatch, and diff auditing so the
// graph stays testable offline and decoupled from shell scripts.

const { StateGraph, Annotation, START, END, interrupt } = require('@langchain/langgraph');
const { validateDispatchSafety } = require('../../safety-filter');

const DevLoopState = Annotation.Root({
  task: Annotation({ reducer: (_, y) => y, default: () => '' }),
  repo: Annotation({ reducer: (_, y) => y, default: () => '' }),
  confirmed: Annotation({ reducer: (_, y) => y, default: () => false }),
  maxRetries: Annotation({ reducer: (_, y) => y, default: () => 2 }),
  attempt: Annotation({ reducer: (_, y) => y, default: () => 0 }),
  spec: Annotation({ reducer: (_, y) => y, default: () => null }),
  safety: Annotation({ reducer: (_, y) => y, default: () => null }),
  approval: Annotation({ reducer: (_, y) => y, default: () => null }),
  dispatchResult: Annotation({ reducer: (_, y) => y, default: () => null }),
  auditResult: Annotation({ reducer: (_, y) => y, default: () => null }),
  status: Annotation({ reducer: (_, y) => y, default: () => 'pending' }),
  error: Annotation({ reducer: (_, y) => y, default: () => null }),
});

/**
 * Create and compile the persistent Dev Loop StateGraph.
 */
function createDevLoopGraph({
  checkpointer = null,
  generateSpec = async ({ task, repo }) => ({ title: task.slice(0, 80), repo }),
  dispatchRun = async ({ task, repo, attempt }) => ({
    ok: true,
    runId: `run-${attempt}`,
    repo,
    task,
    diff: '',
  }),
  auditRun = async () => ({ passed: true, verdict: 'approve', critical: 0 }),
  requireApproval = true,
} = {}) {
  const workflow = new StateGraph(DevLoopState)
    .addNode('generate_spec', async (state) => {
      const spec = await generateSpec({ task: state.task, repo: state.repo });
      return { spec, status: 'spec_ready' };
    })
    .addNode('safety_gate', async (state) => {
      const safety = validateDispatchSafety(state.task, { confirmed: state.confirmed });
      if (!safety.ok) {
        return { safety, status: 'blocked', error: safety.error };
      }
      return { safety, status: 'safe' };
    })
    .addNode('hitl_review', async (state) => {
      if (!requireApproval) {
        return { approval: { approved: true, auto: true }, status: 'approved' };
      }
      const decision = interrupt({
        type: 'dev_loop_approval',
        task: state.task,
        repo: state.repo,
        spec: state.spec,
      });
      const approved = Boolean(decision && decision.approved);
      return {
        approval: { approved, note: (decision && decision.note) || '' },
        status: approved ? 'approved' : 'rejected',
      };
    })
    .addNode('dispatch', async (state) => {
      const nextAttempt = (Number(state.attempt) || 0) + 1;
      const dispatchResult = await dispatchRun({
        task: state.task,
        repo: state.repo,
        spec: state.spec,
        attempt: nextAttempt,
        previousAudit: state.auditResult,
      });
      return { attempt: nextAttempt, dispatchResult, status: 'dispatched' };
    })
    .addNode('diff_audit', async (state) => {
      const diff = (state.dispatchResult && state.dispatchResult.diff) || '';
      const auditResult = await auditRun({
        diff,
        repo: state.repo,
        dispatchResult: state.dispatchResult,
      });
      const passed = Boolean(
        auditResult && auditResult.passed !== false && auditResult.verdict !== 'request_changes'
      );
      return { auditResult, status: passed ? 'ready_for_pr' : 'needs_fix' };
    })
    .addNode('finalize', async (state) => {
      if (state.status === 'ready_for_pr') return { status: 'done' };
      return { status: 'needs_human_review' };
    })
    .addEdge(START, 'generate_spec')
    .addEdge('generate_spec', 'safety_gate')
    .addConditionalEdges(
      'safety_gate',
      (state) => (state.safety && !state.safety.ok ? END : 'hitl_review'),
      { [END]: END, hitl_review: 'hitl_review' }
    )
    .addConditionalEdges(
      'hitl_review',
      (state) => (state.approval && state.approval.approved ? 'dispatch' : END),
      { [END]: END, dispatch: 'dispatch' }
    )
    .addEdge('dispatch', 'diff_audit')
    .addConditionalEdges(
      'diff_audit',
      (state) => {
        if (state.status === 'ready_for_pr') return 'finalize';
        const max = Number.isFinite(state.maxRetries) ? state.maxRetries : 2;
        return state.attempt < max ? 'dispatch' : 'finalize';
      },
      { dispatch: 'dispatch', finalize: 'finalize' }
    )
    .addEdge('finalize', END);

  return workflow.compile(checkpointer ? { checkpointer } : undefined);
}

module.exports = { createDevLoopGraph, DevLoopState };
