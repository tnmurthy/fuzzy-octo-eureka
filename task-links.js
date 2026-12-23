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

module.exports = {
  runTaskId,
  summarizeRuns,
  attachRunsToColumns,
  unlinkedRunsSummary,
  PIPELINE_COLS,
};
