'use strict';
// lib/langgraph/issue-triage-graph.js - LangGraph.js GitHub issue triage workflow:
//   safety_check -> classify_issue -> draft_spec -> select_specialist -> decide_hold -> END
//
// Safe by default: risky issues are held with `needs_confirmation: true` instead
// of auto-dispatching. All heavy calls are injectable for deterministic tests.

const { StateGraph, Annotation, START, END } = require('@langchain/langgraph');
const { validateDispatchSafety } = require('../../safety-filter');
const { keywordKind } = require('../../request-kinds');

const IssueTriageState = Annotation.Root({
  issueNumber: Annotation({ reducer: (_, y) => y, default: () => 0 }),
  title: Annotation({ reducer: (_, y) => y, default: () => '' }),
  body: Annotation({ reducer: (_, y) => y, default: () => '' }),
  repo: Annotation({ reducer: (_, y) => y, default: () => '' }),
  confirmed: Annotation({ reducer: (_, y) => y, default: () => false }),
  safety: Annotation({ reducer: (_, y) => y, default: () => null }),
  kind: Annotation({ reducer: (_, y) => y, default: () => 'change' }),
  spec: Annotation({ reducer: (_, y) => y, default: () => null }),
  specialist: Annotation({ reducer: (_, y) => y, default: () => null }),
  labelsToAdd: Annotation({ reducer: (_, y) => y, default: () => [] }),
  action: Annotation({ reducer: (_, y) => y, default: () => 'hold' }),
  reason: Annotation({ reducer: (_, y) => y, default: () => '' }),
});

/**
 * Create and compile the GitHub issue triage graph.
 */
function createIssueTriageGraph({
  classifyKind = async (text) => keywordKind(text),
  draftSpec = async ({ title, body, repo }) => ({ title, summary: body.slice(0, 200), repo }),
  pickSpecialist = async () => null,
} = {}) {
  const workflow = new StateGraph(IssueTriageState)
    .addNode('safety_check', async (state) => {
      const fullText = `${state.title}\n${state.body}`.trim();
      const safety = validateDispatchSafety(fullText, { confirmed: state.confirmed });
      return { safety };
    })
    .addNode('classify_issue', async (state) => {
      const kind = await classifyKind(`${state.title}\n${state.body}`.trim());
      return { kind: kind || 'change' };
    })
    .addNode('draft_spec', async (state) => {
      if (state.kind === 'answer') return { spec: null };
      const spec = await draftSpec({ title: state.title, body: state.body, repo: state.repo });
      return { spec };
    })
    .addNode('select_specialist', async (state) => {
      const specialist = await pickSpecialist(`${state.title}\n${state.body}`.trim());
      return { specialist: specialist || null };
    })
    .addNode('decide_hold', async (state) => {
      if (state.safety && !state.safety.ok) {
        return {
          action: 'hold_for_confirmation',
          labelsToAdd: ['agent:needs-confirm'],
          reason: state.safety.error,
        };
      }
      if (state.kind === 'answer') {
        return {
          action: 'reply_only',
          labelsToAdd: ['agent:triaged', 'kind:answer'],
          reason: 'Read-only question; answer without opening a code branch.',
        };
      }
      if (state.kind === 'document') {
        return {
          action: 'draft_document',
          labelsToAdd: ['agent:triaged', 'kind:document'],
          reason: 'Documentation request; produce markdown output without modifying source.',
        };
      }
      return {
        action: 'ready_to_dispatch',
        labelsToAdd: ['agent:triaged', 'agent:ready'],
        reason: state.specialist
          ? `Ready for dispatch with specialist ${state.specialist}.`
          : 'Ready for standard agent dispatch.',
      };
    })
    .addEdge(START, 'safety_check')
    .addConditionalEdges(
      'safety_check',
      (state) => (state.safety && !state.safety.ok ? 'decide_hold' : 'classify_issue'),
      { decide_hold: 'decide_hold', classify_issue: 'classify_issue' }
    )
    .addEdge('classify_issue', 'draft_spec')
    .addEdge('draft_spec', 'select_specialist')
    .addEdge('select_specialist', 'decide_hold')
    .addEdge('decide_hold', END);

  return workflow.compile();
}

module.exports = { createIssueTriageGraph, IssueTriageState };
