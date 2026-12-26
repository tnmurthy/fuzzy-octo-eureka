'use strict';
// task-links.js - Hybrid join between Kanban cards (TASKS.md / Supabase)
// and agent runs (runs.jsonl).
//
// Cards represent human intent/backlog; runs are child executions linked via
// `run.taskId` (or legacy `[<taskId>] ` prefix written by dispatchCardTask).
// Pure module: zero dependencies, no I/O.

const PIPELINE_COLS = ['intake', 'planning', 'in_execution', 'verification', 'human_review', 'done'];
const SLIM_FIELDS = ['id', 'agent', 'status', 'kind', 'branch', 'eval_score', 'gate_verdict', 'commits_ahead', 'started_at', 'finished_at', 'task'];

function slimRun(r) {
  const out = {};
  for (const k of SLIM_FIELDS) if (r && r[k] !== undefined) out[k] = r[k];
  if (typeof out.task === 'string' && out.task.length > 140) out.task = `${out.task.slice(0, 137)}…`;
  return out;
}

/** Extract a task id from explicit run.taskId, falling back to legacy "[<id>] ..." prefix. */
function runTaskId(run) {
  if (!run || typeof run !== 'object') return null;
  if (typeof run.taskId === 'string' && run.taskId.trim()) return run.taskId.trim();
  const m = String(run.task || '').match(/^\[([A-Za-z0-9._-]{1,100})\]\s/);
  return m ? m[1] : null;
}

function summarizeRuns(linked) {
  if (!linked || !linked.length) return null;
  // Newest first by started_at (fallback to original order).
  const sorted = [...linked].sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  const running = sorted.filter((r) => r.status === 'running').length;
  const done = sorted.filter((r) => r.status === 'done').length;
  const failed = sorted.filter((r) => ['failed', 'timed_out', 'stale', 'stopped'].includes(r.status)).length;
  const latest = sorted[0];
  const commitsAhead = sorted.reduce((m, r) => Math.max(m, Number(r.commits_ahead || 0)), 0);

  let suggestedColumn = null;
  if (running > 0) suggestedColumn = 'in_execution';
  else if (latest.kind === 'plan' && latest.status === 'done') suggestedColumn = 'planning';
  else if (['failed', 'timed_out', 'stale', 'stopped'].includes(latest.status) || latest.gate_verdict === 'REJECTED') {
    suggestedColumn = 'verification';
  } else if (latest.status === 'done' && commitsAhead > 0) suggestedColumn = 'human_review';
  else if (latest.status === 'done') suggestedColumn = 'done';

  return {
    total: sorted.length,
    running,
    done,
    failed,
    latestRunId: latest.id || null,
    latestAgent: latest.agent || null,
    latestStatus: latest.status || null,
    latestEvalScore: Number.isFinite(latest.eval_score) ? latest.eval_score : null,
    latestVerdict: latest.gate_verdict || null,
    commitsAhead,
    suggestedColumn,
  };
}

/**
 * Attach linked runs and summary badges onto each Kanban column item.
 * Returns a new columns object without mutating the input.
 */
function attachRunsToColumns(columns, runs = []) {
  const byTask = new Map();
  for (const r of runs || []) {
    const tid = runTaskId(r);
    if (!tid) continue;
    if (!byTask.has(tid)) byTask.set(tid, []);
    byTask.get(tid).push(r);
  }

  const out = {};
  for (const [colKey, items] of Object.entries(columns || {})) {
    out[colKey] = (Array.isArray(items) ? items : []).map((item) => {
      const id = item && item.id != null ? String(item.id).trim() : '';
      const linked = id ? byTask.get(id) || [] : [];
      if (!linked.length) return item;
      const summary = summarizeRuns(linked);
      return {
        ...item,
        runs: linked.slice(0, 5).map(slimRun),
        runSummary: summary,
      };
    });
  }
  return out;
}

/**
 * Recent runs not linked to any card currently on the board (e.g. Ask Helper,
 * CLI, or issue-poller runs), newest first.
 */
function unlinkedRunsSummary(runs = [], columns = {}, limit = 12) {
  const knownIds = new Set();
  for (const colKey of PIPELINE_COLS) {
    for (const item of columns[colKey] || []) {
      if (item && item.id != null && String(item.id).trim()) knownIds.add(String(item.id).trim());
    }
  }
  const seen = new Set();
  const out = [];
  const sorted = [...(runs || [])].sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  for (const r of sorted) {
    if (!r || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    const tid = runTaskId(r);
    if (tid && knownIds.has(tid)) continue;
    out.push(slimRun(r));
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Compute alignment stats between Kanban cards and runs.jsonl.
 */
function orphanStatsOf(runs = [], columns = {}) {
  const knownIds = new Set();
  for (const colKey of PIPELINE_COLS) {
    for (const item of columns[colKey] || []) {
      if (item && item.id != null && String(item.id).trim()) knownIds.add(String(item.id).trim());
    }
  }
  const byId = new Map();
  for (const r of runs || []) {
    if (!r || !r.id) continue;
    byId.set(r.id, { ...(byId.get(r.id) || {}), ...r });
  }
  let linkedRuns = 0;
  let staleRunning = 0;
  for (const r of byId.values()) {
    const tid = runTaskId(r);
    if (tid && knownIds.has(tid)) linkedRuns += 1;
    if (r.status === 'stale') staleRunning += 1;
  }
  const totalRuns = byId.size;
  return { totalRuns, linkedRuns, unlinkedRuns: totalRuns - linkedRuns, staleRunning };
}

/**
 * Project live unlinked workflow items (approvals, queued issues, running runs,
 * eval/run failures, review-ready runs, and recent completed runs) into the 6
 * Kanban columns as read-only synthetic cards so the board reflects real state.
 */
function projectLiveWorkflows(
  columns = {},
  { runs = [], approvals = [], queuedIssues = [], limitPerCol = 6 } = {}
) {
  const knownIds = new Set();
  const out = {};
  for (const colKey of PIPELINE_COLS) {
    out[colKey] = Array.isArray(columns[colKey]) ? [...columns[colKey]] : [];
    for (const item of out[colKey]) {
      if (item && item.id != null && String(item.id).trim()) knownIds.add(String(item.id).trim());
    }
  }
  if (Array.isArray(columns.backlog)) out.backlog = [...columns.backlog];
  if (Array.isArray(columns.in_progress)) out.in_progress = [...columns.in_progress];

  // 1. Queued GitHub agent:ready issues -> intake
  for (const issue of (queuedIssues || []).slice(0, limitPerCol)) {
    out.intake.push({
      id: `issue-${issue.number || issue.id || 'q'}`,
      task: issue.title || `Issue #${issue.number}`,
      project: issue.repo || 'github',
      owner: issue.agent || 'IssuePoller',
      decision: 'autonomous',
      source: 'issue',
      synthetic: true,
    });
  }

  // 5. Pending approval cards (incl. eval_gate holds) -> human_review
  for (const ap of (approvals || []).slice(0, limitPerCol)) {
    out.human_review.unshift({
      id: `approval-${String(ap.id || '').slice(0, 8)}`,
      approvalId: ap.id,
      runId: ap.runId || null,
      task: ap.summary || `${ap.tool || 'action'} approval needed`,
      project: ap.repo || 'system',
      owner: ap.kind === 'eval_gate' ? 'Eval Gate' : 'Approval Gate',
      decision: 'sovereign',
      source: ap.kind === 'eval_gate' ? 'eval-gate' : 'approval',
      synthetic: true,
    });
  }

  // Deduplicate and sort unlinked runs newest first.
  const seen = new Set();
  const sorted = [];
  for (const r of [...(runs || [])].sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')))) {
    if (!r || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    const tid = runTaskId(r);
    if (tid && knownIds.has(tid)) continue;
    sorted.push(r);
  }

  const pushLimited = (colKey, card) => {
    const liveCount = out[colKey].filter((x) => x.synthetic).length;
    if (liveCount >= limitPerCol) return;
    out[colKey].push(card);
  };

  for (const r of sorted) {
    const card = {
      id: r.id,
      runId: r.id,
      task: String(r.task || r.id).slice(0, 140),
      project: r.repo ? String(r.repo).split(/[\\/]/).pop() : 'workspace',
      owner: r.specialist || r.agent || 'agent',
      decision: r.kind === 'plan' ? 'copilot' : 'autonomous',
      status: r.status,
      agent: r.agent,
      eval_score: Number.isFinite(Number(r.eval_score)) ? Number(r.eval_score) : null,
      gate_verdict: r.gate_verdict || null,
      budget_exceeded: r.budget_exceeded === true,
      commits_ahead: Number(r.commits_ahead || 0),
      completed: r.finished_at ? String(r.finished_at).slice(0, 10) : '',
      source: 'live-run',
      synthetic: true,
    };

    if (r.status === 'running') {
      pushLimited('in_execution', card);
    } else if (
      ['failed', 'timed_out', 'budget_exceeded', 'stale'].includes(r.status) ||
      r.gate_verdict === 'REJECTED' ||
      r.budget_exceeded === true
    ) {
      pushLimited('verification', card);
    } else if (r.status === 'done' && Number(r.commits_ahead || 0) > 0) {
      card.decision = 'sovereign';
      pushLimited('human_review', card);
    } else if (r.status === 'done' && r.kind === 'plan') {
      pushLimited('planning', card);
    } else if (r.status === 'done') {
      pushLimited('done', card);
    }
  }

  return out;
}

module.exports = {
  runTaskId,
  summarizeRuns,
  attachRunsToColumns,
  unlinkedRunsSummary,
  orphanStatsOf,
  projectLiveWorkflows,
  PIPELINE_COLS,
};
