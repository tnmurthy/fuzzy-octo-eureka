'use strict';
// lib/langgraph/dev-loop-graph.js - LangGraph.js end-to-end dev workflow:
//   spec -> safety_gate -> (blocked -> END | hitl_review interrupt() -> dispatch -> diff_audit -> retry/END)
//
// Persistent across restarts when given a NodeSqliteSaver checkpointer.
// Uses injected hooks for spec generation, dispatch, and diff auditing so the
// graph stays testable offline and decoupled from shell scripts.

const { StateGraph, Annotation, START, END, interrupt } = require('@langchain/langgraph');
const { validateDispatchSafety } = require('../../safety-filter');

const DEFAULT_MIN_EVAL_SCORE = 60;

/**
 * Format eval-gate score, verdict, and trajectory flags into a compact prompt
 * block so retry attempts fix concrete defects instead of repeating failures.
 */
function formatEvalFeedback(auditResult) {
  if (!auditResult || typeof auditResult !== 'object') return '';
  const lines = [];
  const score = Number.isFinite(Number(auditResult.eval_score))
    ? Number(auditResult.eval_score)
    : null;
  const verdict = auditResult.gate_verdict || auditResult.verdict || '';
  if (score !== null || verdict) {
    lines.push(
      `Previous eval gate: ${score !== null ? `score=${score}/100` : 'score=n/a'}${verdict ? ` verdict=${verdict}` : ''}`
    );
  }
  const flags = Array.isArray(auditResult.trajectory_flags) ? auditResult.trajectory_flags : [];
  if (flags.length) {
    lines.push(`Trajectory flags to fix: ${flags.join(', ')}`);
  }
  if (auditResult.reason) {
    lines.push(`Gate reason: ${String(auditResult.reason).slice(0, 400)}`);
  }
  return lines.join('\n');
}

const DevLoopState = Annotation.Root({
  task: Annotation({ reducer: (_, y) => y, default: () => '' }),
  repo: Annotation({ reducer: (_, y) => y, default: () => '' }),
  confirmed: Annotation({ reducer: (_, y) => y, default: () => false }),
  maxRetries: Annotation({ reducer: (_, y) => y, default: () => 2 }),
  minEvalScore: Annotation({ reducer: (_, y) => y, default: () => DEFAULT_MIN_EVAL_SCORE }),
  attempt: Annotation({ reducer: (_, y) => y, default: () => 0 }),
  spec: Annotation({ reducer: (_, y) => y, default: () => null }),
  safety: Annotation({ reducer: (_, y) => y, default: () => null }),
  approval: Annotation({ reducer: (_, y) => y, default: () => null }),
  dispatchResult: Annotation({ reducer: (_, y) => y, default: () => null }),
  auditResult: Annotation({ reducer: (_, y) => y, default: () => null }),
  retryFeedback: Annotation({ reducer: (_, y) => y, default: () => '' }),
  prAllowed: Annotation({ reducer: (_, y) => y, default: () => false }),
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
  minEvalScore = DEFAULT_MIN_EVAL_SCORE,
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
      const retryFeedback = formatEvalFeedback(state.auditResult);
      const dispatchResult = await dispatchRun({
        task: state.task,
        repo: state.repo,
        spec: state.spec,
        attempt: nextAttempt,
        previousAudit: state.auditResult,
        retryFeedback,
      });
      return { attempt: nextAttempt, dispatchResult, retryFeedback, status: 'dispatched' };
    })
    .addNode('diff_audit', async (state) => {
      const diff = (state.dispatchResult && state.dispatchResult.diff) || '';
      const rawAudit = await auditRun({
        diff,
        repo: state.repo,
        dispatchResult: state.dispatchResult,
      });
      const threshold = Number.isFinite(Number(state.minEvalScore))
        ? Number(state.minEvalScore)
        : minEvalScore;
      const hasEvalScore =
        rawAudit &&
        rawAudit.eval_score !== undefined &&
        Number.isFinite(Number(rawAudit.eval_score));
      const score = hasEvalScore ? Number(rawAudit.eval_score) : null;
      const blockedByEval = score !== null && score < threshold;
      const auditResult = blockedByEval
        ? {
            ...rawAudit,
            passed: false,
            blockedByEval: true,
            reason:
              rawAudit.reason || `eval_score ${score} is below minimum PR threshold ${threshold}`,
          }
        : rawAudit;
      const passed = Boolean(
        auditResult &&
        auditResult.passed !== false &&
        auditResult.verdict !== 'request_changes' &&
        auditResult.gate_verdict !== 'REJECTED' &&
        !blockedByEval
      );
      return {
        auditResult,
        retryFeedback: passed ? '' : formatEvalFeedback(auditResult),
        prAllowed: passed,
        status: passed ? 'ready_for_pr' : 'needs_fix',
      };
    })
    .addNode('finalize', async (state) => {
      if (state.status === 'ready_for_pr' && state.prAllowed) {
        return { status: 'done', prAllowed: true };
      }
      return { status: 'needs_human_review', prAllowed: false };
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

module.exports = {
  createDevLoopGraph,
  formatEvalFeedback,
  DEFAULT_MIN_EVAL_SCORE,
  DevLoopState,
};
