'use strict';
// routes/dev-routes.js - LangChain / LangGraph Dev AI Workbench routes (/api/dev/*).

const fs = require('fs');
const path = require('path');

function createDevRoutes({
  DASHBOARD_DIR,
  RUNS_FILE,
  AI_CALLS_FILE,
  OLLAMA_HOST,
  OLLAMA_PORT,
  PERSONA_MODEL,
  rebac,
  getReqUserNode,
  readJsonBody,
  sendJson,
  recordAiCall,
  resolveRepoPath,
  dispatchMemories,
  readRuns,
  readCalls,
  resolveTasksFile,
  searchMemory,
  memory,
}) {
  return function handleDevRoutes(req, res) {
    const devRoute = req.url.split('?')[0];
    if (!devRoute.startsWith('/api/dev/') || req.method !== 'POST') return false;

    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'chat:interact', 'resource:ollama_cluster');
    if (!authVerdict.authorized) {
      sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: chat:interact required',
        path: authVerdict.path,
      });
      return true;
    }
    const ledgerRecord = (call) => recordAiCall(AI_CALLS_FILE, call);
    readJsonBody(req, 128 * 1024)
      .then(async (b) => {
        if (devRoute === '/api/dev/spec') {
          const prompt = String(b.prompt || '').trim();
          if (!prompt) return sendJson(res, 400, { ok: false, error: 'prompt is required' });
          const repo = String(b.repo || '').trim();
          const context = String(b.context || '').trim();
          const repoPath = repo ? resolveRepoPath(repo) : DASHBOARD_DIR;
          const repoFiles = repoPath
            ? require('../lib/langchain/repo-grounding').listRepoFiles(repoPath, { maxFiles: 500 })
            : [];
          const memories = repo ? await dispatchMemories(repo, prompt).catch(() => []) : [];
          const result = await require('../lib/langchain/task-spec').generateTaskSpec({
            prompt,
            repo,
            context,
            memories,
            repoFiles,
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: PERSONA_MODEL,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, memoryCount: memories.length, ...result });
        }
        if (devRoute === '/api/dev/spec/split') {
          if (!b.spec) return sendJson(res, 400, { ok: false, error: 'spec is required' });
          const result = await require('../lib/langchain/spec-splitter').splitSpecIntoSubtasks({
            spec: b.spec,
            repo: String(b.repo || '').trim(),
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: PERSONA_MODEL,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (devRoute === '/api/dev/review') {
          const diff = String(b.diff || '');
          if (!diff.trim()) return sendJson(res, 400, { ok: false, error: 'diff is required' });
          const result = await require('../lib/langchain/pr-review').reviewDiff({
            diff,
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (devRoute === '/api/dev/analyze-log') {
          const log = String(b.log || '');
          if (!log.trim()) return sendJson(res, 400, { ok: false, error: 'log is required' });
          const result = await require('../lib/langchain/log-analyzer').analyzeRunLog({
            log,
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: PERSONA_MODEL,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (devRoute === '/api/dev/antidote') {
          const incident = String(b.incident || '').trim();
          if (!incident) return sendJson(res, 400, { ok: false, error: 'incident is required' });
          const result = await require('../lib/langchain/antidote-chain').synthesizeAntidote({
            incident,
            repo: String(b.repo || '').trim(),
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: PERSONA_MODEL,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (devRoute === '/api/dev/digest') {
          const runs = (readRuns(RUNS_FILE, 50).runs || []).slice(0, 20);
          const calls = readCalls(AI_CALLS_FILE).slice(-100);
          const snapshot =
            b.snapshot && typeof b.snapshot === 'object'
              ? b.snapshot
              : {
                  runs: runs.map((r) => ({ id: r.id, status: r.status, title: r.title || r.task })),
                  recentAiCalls: calls.length,
                };
          const result = await require('../lib/langchain/ops-digest').generateOpsDigest({
            snapshot,
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: PERSONA_MODEL,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (devRoute === '/api/dev/ask') {
          const question = String(b.question || '').trim();
          if (!question) return sendJson(res, 400, { ok: false, error: 'question is required' });
          const repo = String(b.repo || '').trim();
          const repoPath = repo ? resolveRepoPath(repo) : DASHBOARD_DIR;
          const grounding = require('../lib/langchain/repo-grounding');
          const result = await require('../lib/langchain/ops-agent').askOpsAgent({
            question,
            handlers: {
              getRuns: async ({ status, limit }) => {
                const list = readRuns(RUNS_FILE, 100).runs || [];
                return (status ? list.filter((r) => r.status === status) : list).slice(0, limit);
              },
              getTasks: async ({ limit }) => {
                const tFile = resolveTasksFile(DASHBOARD_DIR);
                const parsed = fs.existsSync(tFile) ? fs.readFileSync(tFile, 'utf8') : '';
                return parsed
                  .split(/\r?\n/)
                  .filter((l) => /^\| TASK-/.test(l))
                  .slice(0, limit)
                  .map((l) => ({ line: l }));
              },
              getCosts: async () => {
                const calls = readCalls(AI_CALLS_FILE);
                return { totalCalls: calls.length, recent: calls.slice(-5) };
              },
              searchMemories: async (q) =>
                (await searchMemory(memory.episodicMemory, q, { projectId: repo || null, topK: 5 }))
                  .results,
              listFiles: async (q) => {
                const all = repoPath ? grounding.listRepoFiles(repoPath, { maxFiles: 250 }) : [];
                return grounding.findRelevantFiles(all, q, 20);
              },
            },
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            record: ledgerRecord,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (devRoute === '/api/dev/loop') {
          const { useLangGraph } = require('../lib/langchain/models');
          if (!useLangGraph()) {
            return sendJson(res, 200, {
              ok: true,
              source: 'fallback',
              fallbackReason: 'USE_LANGGRAPH is not enabled',
              status: 'disabled',
            });
          }
          const {
            createDevLoopGraph,
            DEFAULT_MIN_EVAL_SCORE,
          } = require('../lib/langgraph/dev-loop-graph');
          const { createSqliteCheckpointer } = require('../lib/langgraph/sqlite-checkpointer');
          const { Command } = require('@langchain/langgraph');
          const { evaluateRun } = require('../orchestration/eval-gate');
          const threadId = String(b.threadId || `dev-loop-${Date.now()}`).trim();
          const dbFile = path.join(DASHBOARD_DIR, 'logs', 'langgraph-dev-loop.db');
          let checkpointer;
          try {
            fs.mkdirSync(path.dirname(dbFile), { recursive: true });
            checkpointer = createSqliteCheckpointer(dbFile);
          } catch (_) {
            checkpointer = null;
          }
          const minEvalScore = Number.isFinite(Number(b.minEvalScore))
            ? Number(b.minEvalScore)
            : DEFAULT_MIN_EVAL_SCORE;
          const graph = createDevLoopGraph({
            checkpointer,
            minEvalScore,
            requireApproval: b.requireApproval !== false,
            generateSpec: async ({ task, repo }) => {
              const repoPath = repo ? resolveRepoPath(repo) : DASHBOARD_DIR;
              const repoFiles = repoPath
                ? require('../lib/langchain/repo-grounding').listRepoFiles(repoPath, {
                    maxFiles: 500,
                  })
                : [];
              const resSpec = await require('../lib/langchain/task-spec').generateTaskSpec({
                prompt: task,
                repo,
                repoFiles,
                host: OLLAMA_HOST,
                port: OLLAMA_PORT,
                model: PERSONA_MODEL,
                record: ledgerRecord,
              });
              return resSpec.spec || { title: task.slice(0, 80), repo };
            },
            dispatchRun: async ({ task, repo, attempt, retryFeedback }) => ({
              ok: true,
              dryRun: true,
              runId: `${threadId}-a${attempt}`,
              repo,
              task,
              retryFeedback: retryFeedback || '',
              diff: String(b.diff || ''),
            }),
            auditRun: async ({ diff }) => {
              const ev = evaluateRun({
                logText: String(b.log || ''),
                diffText: diff,
                touchedFiles: Array.isArray(b.touchedFiles) ? b.touchedFiles : [],
                exitCode: Number.isFinite(Number(b.exitCode)) ? Number(b.exitCode) : 0,
                status: 'done',
              });
              return {
                ...ev,
                passed: ev.eval_score >= minEvalScore && ev.gate_verdict !== 'REJECTED',
              };
            },
          });
          const config = { configurable: { thread_id: threadId } };
          let state;
          if (typeof b.approved === 'boolean') {
            if (!checkpointer) {
              return sendJson(res, 400, {
                ok: false,
                error: 'Cannot resume dev loop without persistent checkpointer',
              });
            }
            state = await graph.invoke(
              new Command({ resume: { approved: b.approved, note: String(b.note || '') } }),
              config
            );
          } else {
            const task = String(b.task || '').trim();
            if (!task) return sendJson(res, 400, { ok: false, error: 'task is required' });
            state = await graph.invoke(
              {
                task,
                repo: String(b.repo || '').trim(),
                confirmed: Boolean(b.confirmed),
                maxRetries: Number.isFinite(Number(b.maxRetries))
                  ? Math.max(1, Math.min(3, Number(b.maxRetries)))
                  : 2,
                minEvalScore,
              },
              config
            );
          }
          return sendJson(res, 200, {
            ok: true,
            source: 'langgraph',
            threadId,
            interrupted: Boolean(state.__interrupt__),
            interrupt: state.__interrupt__ || null,
            status: state.status,
            prAllowed: Boolean(state.prAllowed),
            attempt: state.attempt || 0,
            spec: state.spec || null,
            auditResult: state.auditResult || null,
            retryFeedback: state.retryFeedback || '',
            error: state.error || null,
          });
        }
        return sendJson(res, 404, { ok: false, error: 'unknown /api/dev route' });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: `bad request: ${err.message}` }));
    return true;
  };
}

module.exports = { createDevRoutes };
