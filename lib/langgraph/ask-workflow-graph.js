'use strict';
// lib/langgraph/ask-workflow-graph.js - LangGraph.js state machine for the Ask
// page lifecycle:
//   classify -> (answer|document -> execute_readonly -> recap)
//            -> (change -> plan -> interrupt("Go ahead") -> execute_change | cancelled)
//
// Execution stays injected (`runReadOnly`, `runPlan`, `runChange`, `summarize`)
// so production wires straight into startDispatch / agent-dispatch.sh (preserving
// Docker boxing, git worktrees, and approval-mcp.js), and tests run deterministically.

const { StateGraph, Annotation, START, END, interrupt, Command, MemorySaver } = require('@langchain/langgraph');
const { keywordKind } = require('../../request-kinds');

const AskState = Annotation.Root({
  request: Annotation({ reducer: (_, y) => y, default: () => '' }),
  kind: Annotation({ reducer: (_, y) => y, default: () => 'answer' }),
  plan: Annotation({ reducer: (_, y) => y, default: () => '' }),
  approved: Annotation({ reducer: (_, y) => y, default: () => false }),
  instruction: Annotation({ reducer: (_, y) => y, default: () => '' }),
  reply: Annotation({ reducer: (_, y) => y, default: () => '' }),
  recap: Annotation({ reducer: (_, y) => y, default: () => null }),
  status: Annotation({ reducer: (_, y) => y, default: () => 'new' }),
});

/**
 * Build and compile the Ask page HITL workflow graph.
 * @param {object} [deps]
 * @param {(text: string) => Promise<{kind: string}>} [deps.classify]
 * @param {(state: object) => Promise<string>} [deps.runReadOnly]
 * @param {(state: object) => Promise<string>} [deps.runPlan]
 * @param {(state: object) => Promise<string>} [deps.runChange]
 * @param {(state: object) => Promise<object|null>} [deps.summarize]
 * @param {object} [deps.checkpointer]
 */
function createAskWorkflowGraph({
  classify = async (text) => ({ kind: keywordKind(text) }),
  runReadOnly = async (state) => `[readonly:${state.kind}] ${state.request}`,
  runPlan = async (state) => state.plan || `Plan for: ${state.request}`,
  runChange = async (state) => `Applied: ${state.instruction || state.request}`,
  summarize = async (state) => ({ done: [state.reply.slice(0, 80)] }),
  checkpointer = new MemorySaver(),
} = {}) {
  const workflow = new StateGraph(AskState)
    .addNode('classify', async (state) => {
      const out = await classify(state.request);
      const kind = ['answer', 'document', 'change'].includes(out?.kind) ? out.kind : 'answer';
      return { kind, status: 'classified' };
    })
    .addNode('execute_readonly', async (state) => {
      const reply = await runReadOnly(state);
      return { reply: String(reply || ''), status: 'done' };
    })
    .addNode('make_plan', async (state) => {
      const plan = await runPlan(state);
      return { plan: String(plan || ''), status: 'awaiting_approval' };
    })
    .addNode('approval', async (state) => {
      const decision = interrupt({
        action: 'approve_plan',
        kind: state.kind,
        plan: state.plan,
      });
      const approved = Boolean(decision && decision.approved);
      const instruction = decision && decision.instruction ? String(decision.instruction) : '';
      return { approved, instruction, status: approved ? 'approved' : 'cancelled' };
    })
    .addNode('execute_change', async (state) => {
      const reply = await runChange(state);
      return { reply: String(reply || ''), status: 'done' };
    })
    .addNode('build_recap', async (state) => {
      const recap = await summarize(state);
      return { recap: recap || null };
    })
    .addEdge(START, 'classify')
    .addConditionalEdges('classify', (state) => (state.kind === 'change' ? 'make_plan' : 'execute_readonly'), {
      make_plan: 'make_plan',
      execute_readonly: 'execute_readonly',
    })
    .addEdge('make_plan', 'approval')
    .addConditionalEdges('approval', (state) => (state.approved ? 'execute_change' : END), {
      execute_change: 'execute_change',
      [END]: END,
    })
    .addEdge('execute_readonly', 'build_recap')
    .addEdge('execute_change', 'build_recap')
    .addEdge('build_recap', END);

  return workflow.compile({ checkpointer });
}

/**
 * Advance a plan-approval transition through the Ask LangGraph workflow.
 * Seeds the thread at `awaiting_approval` if it was started before LangGraph
 * was enabled, then resumes with `approved: true` so `runChange` executes.
 */
async function approvePlanViaGraph({ graph, threadId, request, planText, instruction }) {
  const cfg = { configurable: { thread_id: String(threadId) } };
  const existing = await graph.getState(cfg).catch(() => null);
  if (!existing || !existing.values || existing.values.status !== 'awaiting_approval') {
    await graph.invoke({ request: String(request || ''), kind: 'change', plan: String(planText || '') }, cfg);
  }
  return graph.invoke(
    new Command({ resume: { approved: true, instruction: String(instruction || '') } }),
    cfg
  );
}

module.exports = { createAskWorkflowGraph, approvePlanViaGraph, AskState };
