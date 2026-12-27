'use strict';
// orchestration/clickup-poller.js - ClickUp two-way sync + agent work queue.
//
// Runs as PM2 daemon `ClickUpPoller` against ArunachalaDashboard (:8787):
//   1. Syncs configured ClickUp lists into logs/clickup-tasks.json so
//      GET /api/tasks merges them onto the 6-column Kanban board.
//   2. Watches for tasks tagged `agent:ready` (authored by CLICKUP_AUTHORS,
//      defaulting to the authenticated token owner). Claims with `agent:running`,
//      moves status to `in development`, and dispatches through
//      POST /api/dispatch/run with taskId `cu-<clickupId>`.
//   3. On completion, posts a comment with run ID / eval score / summary,
//      swaps tag to `agent:review` | `agent:no-changes` | `agent:failed`, and
//      updates the ClickUp status accordingly.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createClickUpClient } = require('./clickup-client');
const {
  DEFAULT_CACHE_FILE,
  parseListIds,
  syncClickUpCache,
  pipelineToClickUpStatus,
  patchCachedTask,
} = require('./clickup-sync');
const { gateDecision } = require('./eval-gate');
const { readJson, writeJsonAtomic } = require('../lib/json-store');

const TAGS = {
  ready: 'agent:ready',
  running: 'agent:running',
  review: 'agent:review',
  failed: 'agent:failed',
  noChanges: 'agent:no-changes',
  confirmed: 'agent:confirmed',
  needsConfirm: 'agent:needs-confirm',
};

const AGENTS = ['claude', 'hermes', 'codex', 'noop', 'auto'];
const LOST_AFTER_MS = 10 * 60 * 1000;
const MAX_BODY_CHARS = 8000;

function pickAgent(tags = [], fallback = 'hermes') {
  const names = (tags || []).map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean);
  const chosen = AGENTS.find((a) => names.includes(`agent:${a}`));
  const spec = names.find((n) => /^specialist:[a-z0-9][a-z0-9-]{1,60}$/.test(n));
  return {
    agent: chosen || fallback,
    confirmed: names.includes(TAGS.confirmed),
    specialist: spec ? spec.slice('specialist:'.length) : null,
  };
}

function parseRepoMap(raw, fallbackRepo = 'fuzzy-octo-eureka') {
  const map = new Map();
  if (typeof raw === 'string' && raw.trim()) {
    for (const entry of raw.split(',')) {
      const eq = entry.indexOf('=');
      if (eq === -1) continue;
      const listId = entry.slice(0, eq).trim();
      const repo = entry.slice(eq + 1).trim();
      if (listId && repo) map.set(listId, repo);
    }
  }
  return {
    resolve(listId) {
      return map.get(String(listId)) || fallbackRepo;
    },
  };
}

function buildClickUpTaskPrompt(task, repoName) {
  const body = String(task.description || '(no description)').slice(0, MAX_BODY_CHARS);
  const metaLines = [
    task.link ? `URL: ${task.link}` : '',
    task.priority && task.priority.level ? `Priority: ${task.priority.level}` : '',
    task.dueDate ? `Due date: ${task.dueDate}` : '',
    task.parentId ? `Parent task: ${task.parentId}` : '',
  ].filter(Boolean);
  return [
    `ClickUp task ${task.clickupId} (${task.project || 'ClickUp'}): ${task.task}`,
    ...metaLines,
    '',
    body,
    '',
    '---',
    `Repository: ${repoName}`,
    'Done means: the requested work or artifact is completed and committed cleanly on this branch (with tests passing if code changed).',
    'Do not push directly; results will be reported back to ClickUp for review.',
  ]
    .filter((line, idx, arr) => line !== '' || arr[idx - 1] !== '')
    .join('\n');
}

function createClickUpPoller(deps) {
  const {
    clickup,
    dispatch,
    readRuns,
    loadState,
    saveState,
    listIds,
    cacheFile = DEFAULT_CACHE_FILE,
    repoMap = parseRepoMap(''),
    authors = [],
    ownerId = null,
    maxConcurrent = 2,
    defaultAgent = 'hermes',
    minEvalScore = 60,
    evalGateMode = 'block',
    requestGateApproval = null,
    suggestSpecialist = null,
    triageIssue = null,
    syncCache = syncClickUpCache,
    readLog = () => '',
    now = Date.now,
    log = console.log,
  } = deps;

  const allowedAuthors = new Set(
    (authors || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean)
  );
  if (!allowedAuthors.size && ownerId) {
    allowedAuthors.add(String(ownerId).trim().toLowerCase());
  }

  let state = loadState() || { active: {} };
  if (!state.active) state.active = {};

  const persist = () => saveState(state);
  const activeCount = () => Object.keys(state.active).length;

  function isAuthorized(task) {
    if (!allowedAuthors.size) return false; // fail closed when owner unknown
    return Boolean(task.creatorId && allowedAuthors.has(String(task.creatorId).toLowerCase()));
  }

  async function swapTag(clickupId, fromTag, toTag) {
    await clickup.removeTag(clickupId, fromTag);
    await clickup.addTag(clickupId, toTag);
  }

  async function setStatus(clickupId, pipelineStatus) {
    const target = pipelineToClickUpStatus(pipelineStatus);
    try {
      await clickup.updateTask(clickupId, { status: target });
      patchCachedTask(cacheFile, clickupId, { clickupStatus: target, status: pipelineStatus });
    } catch (err) {
      log(`[clickup-poller] status update failed for ${clickupId} -> ${target}: ${err.message}`);
    }
  }

  async function finishRun(runId, job, run) {
    const { clickupId } = job;
    const commits = Number(run.commits_ahead) || 0;
    const answer = String(readLog(run.log) || '').trim().slice(0, 1500);
    const hasEvalScore = run.eval_score !== undefined && Number.isFinite(Number(run.eval_score));
    const evalScore = hasEvalScore ? Number(run.eval_score) : null;
    const evalLine = hasEvalScore
      ? `Eval score: ${evalScore}/100${run.gate_verdict ? ` (${run.gate_verdict})` : ''}`
      : '';

    if (run.status === 'done' && commits > 0) {
      const decision = gateDecision({
        level: job.level || run.level || 'auto',
        evalScore,
        minEvalScore,
        mode: evalGateMode,
      });
      if (decision.blocked && decision.action === 'needs_approval' && requestGateApproval) {
        try {
          await requestGateApproval({
            runId,
            repo: job.repo,
            level: job.level || run.level || 'auto',
            evalScore,
            minEvalScore,
            verdict: run.gate_verdict || 'FLAGGED',
            flags: Array.isArray(run.trajectory_flags) ? run.trajectory_flags : [],
            branch: job.branch,
            title: `ClickUp ${clickupId}: ${job.title}`,
          });
        } catch (err) {
          log(`[clickup-poller] gate approval request failed: ${err.message}`);
        }
        await swapTag(clickupId, TAGS.running, TAGS.needsConfirm);
        await setStatus(clickupId, 'verification');
        await clickup.comment(
          clickupId,
          `Agent run ${runId} finished with ${commits} commit(s), held by eval gate (${evalLine}). Approval requested in ArunachalaDashboard.`
        );
        return;
      }

      await swapTag(clickupId, TAGS.running, TAGS.review);
      await setStatus(clickupId, 'human_review');
      const lines = [
        `Agent run ${runId} (${job.agent}) finished with ${commits} commit(s) on branch ${job.branch}.`,
        evalLine,
        answer ? `\nSummary:\n${answer}` : '',
      ].filter(Boolean);
      await clickup.comment(clickupId, lines.join('\n'));
      log(`[clickup-poller] ${clickupId} done -> review (${runId})`);
      return;
    }

    if (run.status === 'done') {
      await swapTag(clickupId, TAGS.running, TAGS.noChanges);
      await setStatus(clickupId, 'human_review');
      const lines = [
        `Agent run ${runId} (${job.agent}) finished with no new commits.`,
        evalLine,
        answer ? `\nOutput:\n${answer}` : '',
      ].filter(Boolean);
      await clickup.comment(clickupId, lines.join('\n'));
      log(`[clickup-poller] ${clickupId} done (no changes) (${runId})`);
      return;
    }

    await swapTag(clickupId, TAGS.running, TAGS.failed);
    await setStatus(clickupId, 'verification');
    await clickup.comment(
      clickupId,
      `Agent run ${runId} (${job.agent}) ended with status: ${run.status}.${run.log ? ` Log: ${run.log}` : ''}`
    );
    log(`[clickup-poller] ${clickupId} failed (${run.status}) (${runId})`);
  }

  async function reconcileActive(runs) {
    const byId = new Map((runs || []).map((r) => [r.id, r]));
    const activeIds = Object.keys(state.active);
    let changed = false;

    for (const runId of activeIds) {
      const job = state.active[runId];
      const run = byId.get(runId);
      if (!run) {
        if (now() - (job.dispatchedAt || 0) > LOST_AFTER_MS) {
          log(`[clickup-poller] ${job.clickupId} run ${runId} lost after timeout`);
          try {
            await swapTag(job.clickupId, TAGS.running, TAGS.failed);
            await clickup.comment(
              job.clickupId,
              `Agent run ${runId} did not appear in runs.jsonl within 10m.`
            );
          } catch (_) {}
          delete state.active[runId];
          changed = true;
        }
        continue;
      }
      if (run.status === 'running') continue;

      try {
        await finishRun(runId, job, run);
      } catch (err) {
        job.finishAttempts = (job.finishAttempts || 0) + 1;
        log(`[clickup-poller] finish failed for ${job.clickupId} (attempt ${job.finishAttempts}): ${err.message}`);
        if (job.finishAttempts < 3) {
          changed = true;
          continue;
        }
      }
      delete state.active[runId];
      changed = true;
    }

    if (changed) persist();
  }

  async function dispatchReady(tasks) {
    const activeClickUpIds = new Set(Object.values(state.active).map((j) => j.clickupId));
    for (const task of tasks || []) {
      if (activeCount() >= maxConcurrent) break;
      const tags = Array.isArray(task.tags) ? task.tags : [];
      if (!tags.includes(TAGS.ready) || tags.includes(TAGS.running)) continue;
      if (activeClickUpIds.has(task.clickupId)) continue;
      if (!isAuthorized(task)) {
        log(`[clickup-poller] skip ${task.clickupId}: creator ${task.creatorId || 'unknown'} not in CLICKUP_AUTHORS`);
        continue;
      }

      const { agent, confirmed, specialist: taggedSpec } = pickAgent(tags, defaultAgent);
      let specialist = taggedSpec;

      if (triageIssue && !confirmed) {
        try {
          const triaged = await triageIssue({
            title: task.task,
            body: task.description || '',
            labels: tags,
          });
          if (triaged && triaged.safe === false) {
            await swapTag(task.clickupId, TAGS.ready, TAGS.needsConfirm);
            await clickup.comment(
              task.clickupId,
              `Held by safety triage: ${triaged.reason || 'needs owner confirmation'}. Add tag "${TAGS.confirmed}" and "${TAGS.ready}" to run.`
            );
            continue;
          }
          if (!specialist && triaged && triaged.specialist) specialist = triaged.specialist;
        } catch (err) {
          log(`[clickup-poller] triage skipped for ${task.clickupId}: ${err.message}`);
        }
      }

      if (!specialist && suggestSpecialist) {
        try {
          specialist = await suggestSpecialist(`${task.task}\n${task.description || ''}`);
        } catch (_) {}
      }

      const repo = repoMap.resolve(task.clickupListId);
      const branch = `clickup/${String(task.clickupId).toLowerCase()}`;
      const traceId = crypto.randomUUID ? crypto.randomUUID() : `cu-${task.clickupId}-${now()}`;

      await swapTag(task.clickupId, TAGS.ready, TAGS.running);
      await setStatus(task.clickupId, 'in_execution');

      try {
        const { runId } = await dispatch({
          agent,
          repo,
          branch,
          task: buildClickUpTaskPrompt(task, repo),
          taskId: task.id, // cu-<clickupId> so task-links.js attaches run badges
          confirmed,
          traceId,
          ...(specialist ? { specialist } : {}),
        });
        state.active[runId] = {
          clickupId: task.clickupId,
          listId: task.clickupListId,
          title: task.task,
          repo,
          branch,
          agent,
          traceId,
          dispatchedAt: now(),
        };
        activeClickUpIds.add(task.clickupId);
        persist();
        await clickup.comment(
          clickupIdOr(task),
          `Claimed by Arunachala (${agent}${specialist ? ` / ${specialist}` : ''}). Run ID: ${runId} on branch ${branch}.`
        );
        log(`[clickup-poller] ${task.clickupId} -> ${agent} run ${runId} (${repo})`);
      } catch (err) {
        log(`[clickup-poller] dispatch failed for ${task.clickupId}: ${err.message}`);
        await swapTag(task.clickupId, TAGS.running, TAGS.failed);
        await clickup.comment(clickupIdOr(task), `Failed to dispatch agent run: ${err.message}`);
      }
    }
  }

  function clickupIdOr(task) {
    return task && task.clickupId ? task.clickupId : '';
  }

  async function tick() {
    const syncResult = await syncCache({
      client: clickup,
      listIds,
      cacheFile,
      includeClosed: true,
      includeSubtasks: process.env.CLICKUP_INCLUDE_SUBTASKS !== 'false',
      now,
    });
    if (syncResult.errors && syncResult.errors.length) {
      for (const e of syncResult.errors) {
        log(`[clickup-poller] list ${e.listId} sync error: ${e.error}`);
      }
    }
    const cache = readJson(cacheFile, { tasks: [] });
    const tasks = Array.isArray(cache && cache.tasks) ? cache.tasks : [];

    const runs = readRuns ? readRuns() : [];
    await reconcileActive(runs);
    await dispatchReady(tasks);
    return syncResult;
  }

  return { tick, reconcileActive, dispatchReady, isAuthorized };
}

if (require.main === module) {
  const { loadEnv } = require('../load-env');
  const { readRuns } = require('../runs-reader');
  loadEnv(path.join(__dirname, '..'));

  const DASHBOARD = (process.env.DASHBOARD_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const RUNS_FILE =
    process.env.AGENT_RUNS_FILE ||
    path.resolve(__dirname, '../../../../04_internal/agent-runs/runs.jsonl');
  const CACHE_FILE = process.env.CLICKUP_CACHE_FILE || DEFAULT_CACHE_FILE;
  const STATE_FILE =
    process.env.CLICKUP_STATE_FILE || path.join(__dirname, '..', 'logs', 'clickup-poller-state.json');
  const INTERVAL_MS = Math.max(15000, Number(process.env.CLICKUP_INTERVAL_MS) || 60000);
  const IDLE_LOG_MS = 60 * 60 * 1000;

  async function dispatch(payload) {
    const res = await fetch(`${DASHBOARD}/api/dispatch/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.runId) throw new Error(body.error || `dashboard HTTP ${res.status}`);
    return { runId: body.runId };
  }

  let poller = null;
  let busy = false;
  let lastIdleLog = 0;

  async function loop() {
    if (busy) return;
    busy = true;
    try {
      if (!poller) {
        const token = process.env.CLICKUP_API_TOKEN;
        if (!token) {
          if (Date.now() - lastIdleLog > IDLE_LOG_MS) {
            console.error(
              '[clickup-poller] idle: CLICKUP_API_TOKEN is not set (add to .env or SECRETS_ENV_FILE, then pm2 restart ClickUpPoller --update-env)'
            );
            lastIdleLog = Date.now();
          }
          return;
        }
        const clickup = createClickUpClient({ token });
        let ownerId = null;
        try {
          const user = await clickup.getUser();
          ownerId = user && user.id != null ? String(user.id) : null;
        } catch (err) {
          console.error(`[clickup-poller] getUser failed: ${err.message}`);
        }
        const listIds = parseListIds(process.env.CLICKUP_LIST_IDS);
        const authors = (process.env.CLICKUP_AUTHORS || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const pickSpec =
          process.env.POLLER_AUTO_SPECIALIST === 'false'
            ? null
            : async (text) => {
                const res = await fetch(
                  `${DASHBOARD}/api/agents/specialists/suggest?q=${encodeURIComponent(text.slice(0, 500))}`,
                  { signal: AbortSignal.timeout(10000) }
                );
                const body = await res.json().catch(() => ({}));
                const top = res.ok && Array.isArray(body.suggestions) ? body.suggestions[0] : null;
                return top && /^[a-z0-9][a-z0-9-]{1,60}$/.test(top.slug) ? top.slug : null;
              };

        poller = createClickUpPoller({
          clickup,
          dispatch,
          readRuns: () => readRuns(RUNS_FILE, 5000).runs || [],
          loadState: () => readJson(STATE_FILE, { active: {} }),
          saveState: (s) => writeJsonAtomic(STATE_FILE, s),
          listIds,
          cacheFile: CACHE_FILE,
          repoMap: parseRepoMap(
            process.env.CLICKUP_REPO_MAP || '',
            process.env.CLICKUP_DEFAULT_REPO || 'fuzzy-octo-eureka'
          ),
          authors,
          ownerId,
          maxConcurrent: Number(process.env.CLICKUP_MAX_CONCURRENT) || 2,
          defaultAgent: process.env.CLICKUP_DEFAULT_AGENT || 'hermes',
          minEvalScore: Number.isFinite(Number(process.env.POLLER_MIN_EVAL_SCORE))
            ? Number(process.env.POLLER_MIN_EVAL_SCORE)
            : 60,
          evalGateMode: String(process.env.POLLER_EVAL_GATE_MODE || 'block').trim().toLowerCase(),
          suggestSpecialist: pickSpec,
          requestGateApproval: async (payload) => {
            const res = await fetch(`${DASHBOARD}/api/agents/approvals/gate-review`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(10000),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || `approval HTTP ${res.status}`);
            return body;
          },
          triageIssue: require('../lib/langchain/models').useLangGraph()
            ? (() => {
                const { createIssueTriageGraph } = require('../lib/langgraph/issue-triage-graph');
                const triageGraph = createIssueTriageGraph({
                  pickSpecialist: pickSpec || (async () => null),
                });
                return (input) => triageGraph.invoke(input);
              })()
            : null,
          readLog: (file) => {
            if (!file) return '';
            try {
              const text = fs.readFileSync(file, 'utf8');
              return text.length > 200000 ? text.slice(-200000) : text;
            } catch (_) {
              return '';
            }
          },
        });
        console.log(
          `[clickup-poller] watching ${listIds.length} list(s) every ${INTERVAL_MS / 1000}s (owner=${ownerId || 'unknown'})`
        );
      }
      await poller.tick();
    } catch (err) {
      console.error(`[clickup-poller] tick failed: ${err.message}`);
      if (/401|403/.test(err.message)) poller = null;
    } finally {
      busy = false;
    }
  }

  loop();
  setInterval(loop, INTERVAL_MS);
}

module.exports = {
  TAGS,
  pickAgent,
  parseRepoMap,
  buildClickUpTaskPrompt,
  createClickUpPoller,
};
