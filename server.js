// server.js - Arunachala Operations Center local server
//
// Zero external dependencies (only Node's built-in http/fs/path modules),
// so `node server.js` just works without npm install.
//
// Replaces the old script-tag-injection telemetry trick: this dashboard
// used to be opened as a local file:// document, where fetch() of local
// JSON is blocked by CORS. Serving everything over http://localhost lifts
// that restriction, so the frontend can now use plain fetch().
//
// Usage:
//   node server.js
//   -> open http://localhost:8787

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const ReBACEngine = require('./rebac-engine');
const { resolveOpenclawBin } = require('./orchestration/openclaw-bin');

// Per-person settings (paths, name) live in .env next to this file, so each
// teammate runs the same code with their own values. See .env.example.
// Secrets (e.g. SUPABASE_PASSWORD) can live in a separate file named by
// SECRETS_ENV_FILE, so they stay in the secrets folder (load-env.js).
require('./load-env').loadEnv(__dirname);

const PORT = process.env.PORT || 8787;
// Loopback only: the Cloudflare tunnel and every local caller (telemetry,
// OpenClaw) connect via 127.0.0.1, so nothing on the LAN needs this port.
const HOST = process.env.HOST || '127.0.0.1';

// Second lock behind Cloudflare Access (see access-auth.js). The AUD tag and
// team domain identify the "Arunachala Dashboard" Access app; neither is secret.
const { createAccessGate } = require('./access-auth');
const accessGate = createAccessGate({
  teamDomain: process.env.ACCESS_TEAM_DOMAIN || 'crimson-shape-5caa.cloudflareaccess.com',
  aud: process.env.ACCESS_AUD || 'a1267517591dc2a4da23dba816a1a929d96cc4ff12c926ac17e9303255d6c8bd',
  publicHostnames: (process.env.PUBLIC_HOSTNAMES || 'team.mytestbed.tech').split(','),
  allowedEmails: (process.env.ACCESS_ALLOWED_EMAILS || '').split(',').filter(Boolean),
});

// P0.2: the Drisyon portal (8788) has no Access app of its own yet, so agents
// stay off there for tunnelled requests until ACCESS_AUD is set for it.
const agentsGate = require('./agents-gate');
const IS_DRISYON_PORTAL = PORT == 8788 || process.env.STRICT_TENANT_ISOLATION === 'true';
const PORTAL_HAS_ACCESS = !IS_DRISYON_PORTAL || Boolean(process.env.ACCESS_AUD);

// Ask page request kinds (request-kinds.js): answer / document / plan / change.
const requestKinds = require('./request-kinds');

// P0.3-P0.5: one identity per person (identity.js).
const identity = require('./identity');
const PORTAL = identity.portalName(IS_DRISYON_PORTAL);
const tenantActorOf = (req) =>
  identity.tenantActor({
    local: !accessGate.requiresAccess(req),
    headerActor: req.headers && req.headers['x-rebac-actor'],
    isDrisyonPortal: IS_DRISYON_PORTAL,
  });
const auth = require('./auth');
const { getHostSpecs } = require('./host-specs');
const DASHBOARD_DIR = __dirname;
const TELEMETRY_FILE = path.join(DASHBOARD_DIR, 'telemetry.json');
const HISTORY_FILE = path.join(DASHBOARD_DIR, 'history.json');
const OPENCLAW_CACHE_FILE = path.join(DASHBOARD_DIR, 'openclaw-status.json');
const STACK_ROOT = process.env.STACK_ROOT || path.resolve(DASHBOARD_DIR, '../../..');
// Written by orchestration/agent-dispatch.sh: one start and one end line per
// task handed to Claude, Codex, Antigravity or Hermes.
const RUNS_FILE =
  process.env.AGENT_RUNS_FILE || path.join(STACK_ROOT, '04_internal', 'agent-runs', 'runs.jsonl');
// Default: the parent of the active-projects folder this dashboard lives in.
const PROJECTS_DIR = process.env.PROJECTS_DIR || path.resolve(DASHBOARD_DIR, '..');
const { readRuns: readAllRuns } = require('./runs-reader');
// P0.6: everything below sees only this portal's runs (portal-scope.js); the
// Supabase run sync alone reads them all (it is the outbox for every run).
const portalScope = require('./portal-scope');
const readRuns = portalScope.scopedReader(readAllRuns, PORTAL);
const { readOrigin, prUrlOf } = require('./repo-registry');
const { isSameSiteJson } = require('./agents-api');
const { promptWriteRefusal } = require('./prompt-write-guard');
const { recordRunReflection } = require('./task-reflection');
const { auditDiff } = require('./code-auditor');
const { createCohortCandidates } = require('./cohort-candidates');
const opsInsights = require('./ops-insights');
const evalsLabApi = require('./evals-lab-api').createEvalsLabApi({
  nightlyDir: path.join(DASHBOARD_DIR, 'logs', 'eval-nightly'),
});
const cohortCandidates = createCohortCandidates({ file: path.join(DASHBOARD_DIR, 'logs', 'cohort-candidates.json') });
const {
  getInvoicingSummary,
  generateMilestoneSOW,
  estimateOnboardingMargin,
  SOW_TEMPLATES,
} = require('./invoicing');
const DrisyonMemoryEngine = require('./memory-engine');
const memory = new DrisyonMemoryEngine({
  storagePath: path.join(DASHBOARD_DIR, 'drisyon-memory.json'),
});
const { createCockpitEngine } = require('./cockpit-engine');
const cockpit = createCockpitEngine({
  loadRuns: () => readRuns(RUNS_FILE, 500).runs || [],
  memoryEngine: memory,
});
const { createLedgerDB } = require('./ledger-db');
const ledgerDB = createLedgerDB();
const { createDirectionLayer } = require('./direction-layer');
const directionLayer = createDirectionLayer({
  initialRules: ledgerDB.loadDirectionRules(),
  ledgerDB,
});
const { createSkillLoader } = require('./skill-loader');
const skillLoader = createSkillLoader();
const { createQualityGatekeeper } = require('./quality-gatekeeper');
const qualityGatekeeper = createQualityGatekeeper({ ledgerDB });
const { createBlackboard } = require('./blackboard');
const blackboard = createBlackboard({ ledgerDB, memoryEngine: memory });
// Shared team context in Supabase; null (local files only) unless .env has
// the SUPABASE_* settings and TEAM_ID. See team-store/index.js.
const teamStore = require('./team-store').createTeamStore(process.env, {
  readRuns: readAllRuns,
  runsFile: RUNS_FILE,
  stateFile: path.join(DASHBOARD_DIR, 'logs', 'run-sync-state.json'),
  callsFile: path.join(DASHBOARD_DIR, 'logs', 'ai-calls.jsonl'),
  callStateFile: path.join(DASHBOARD_DIR, 'logs', 'ai-sync-state.json'),
  readMemories: () => memory.episodicMemory,
  memoryStateFile: path.join(DASHBOARD_DIR, 'logs', 'memory-sync-state.json'),
});
if (teamStore) teamStore.start();
const { parseTasksMd, resolveTasksFile, addLocalTask, moveLocalTask } = require('./tasks-md');
const { attachRunsToColumns, unlinkedRunsSummary } = require('./task-links');
const { validateDispatchSafety } = require('./safety-filter');
const { checkDispatchCap, parseCap } = require('./dispatch-cap');
const { buildContextView } = require('./context-view');
const { resolveFollowUp, followUpStatus, switchedHelper } = require('./followup');
// agency-agents personas (specialists/), optional role guidance per dispatch.
const specialists = require('./specialists').createSpecialists();
const { validateNewTask, validateStatus } = require('./team-store/tasks');
const {
  recordTranscript,
  getTranscripts,
  clearTranscripts,
  exportTranscriptsMarkdown,
} = require('./chat-transcripts');
const { classifyTaskDifficulty, routeTask } = require('./orchestration/model-router');
const precompactPreserver = require('./precompact-preserver');
const incidentToAntidote = require('./incident-to-antidote');
const evalHarness = require('./eval-harness');

// Ollama connection details (can be local or remote, e.g. a Mac Studio on LAN/VPN)
const OLLAMA_HOST = process.env.OLLAMA_HOST || '127.0.0.1';
const OLLAMA_PORT = Number(process.env.OLLAMA_PORT) || 11434;

// Memory search by meaning: local nomic-embed-text embeddings, cached on
// disk; keyword scoring when Ollama is down or MEMORY_EMBEDDINGS=false.
const { createEmbedder } = require('./embeddings');
const { semanticSearch, docText } = require('./memory-search');
const embedder =
  process.env.MEMORY_EMBEDDINGS === 'false'
    ? null
    : createEmbedder({
        host: OLLAMA_HOST,
        port: OLLAMA_PORT,
        model: process.env.EMBED_MODEL || 'nomic-embed-text',
        cacheFile: path.join(DASHBOARD_DIR, 'logs', 'embeddings-cache.json'),
        onCall: (call) => recordAiCall(AI_CALLS_FILE, call),
      });
const { buildDispatchPrompt, withTimeout } = require('./dispatch-context');
const DISPATCH_CONTEXT_TIMEOUT_MS = 4000;
const DISPATCH_CONTEXT_TOP_K = 3;
// Memories for a dispatch: team-wide when team sync is on, scoped to this repo
// plus global/all entries (another repo's client notes stay out).
function dispatchMemories(repo, task) {
  if (process.env.DISPATCH_MEMORY_CONTEXT === 'false') return Promise.resolve([]);
  const entries = teamStore
    ? teamStore.teamMemories().catch(() => memory.episodicMemory)
    : Promise.resolve(memory.episodicMemory);
  const lookup = entries
    .then((list) => searchMemory(list, task, { projectId: repo, topK: DISPATCH_CONTEXT_TOP_K }))
    .then((out) => out.results);
  return withTimeout(lookup, DISPATCH_CONTEXT_TIMEOUT_MS, []);
}
function searchMemory(entries, query, options) {
  if (!embedder)
    return Promise.resolve({
      ranker: 'keywords',
      results: memory.searchEntries(entries, query, options),
    });
  return semanticSearch({ engine: memory, embedder, entries, query, options });
}
// Warm the cache for local memories in the background, so the first
// search does not pay for embedding every entry.
const EMBED_WARMUP_DELAY_MS = 15000;
if (embedder) {
  setTimeout(() => {
    embedder
      .embedDocuments(memory.episodicMemory.map(docText))
      .catch((err) => console.error(`embedding warm-up skipped: ${err.message}`));
  }, EMBED_WARMUP_DELAY_MS);
}

// Persona chat model. gemma3:4b answers at ~6.5 tok/s on this CPU-only box;
// qwen2.5:7b at ~3.1, which runs past the 45 s chat timeout on a full answer.
// A teammate with a GPU can set PERSONA_MODEL=qwen2.5:7b in .env.
const PERSONA_MODEL = process.env.PERSONA_MODEL || 'gemma3:4b';
// Ollama's length cap is num_predict (max_length is not an Ollama option and
// was silently ignored). ~400 tokens fits the 45 s timeout at gemma's speed.
const PERSONA_MAX_TOKENS = Number(process.env.PERSONA_MAX_TOKENS) || 400;

// Every model call goes in logs/ai-calls.jsonl (the bridge appends its router
// calls to the same file); team-store syncs it to Supabase when configured.
const AI_CALLS_FILE = path.join(DASHBOARD_DIR, 'logs', 'ai-calls.jsonl');
const { recordAiCall, readCalls, ollamaUsage } = require('./team-store/ai-ledger');
function recordPersonaCall(purpose, ollamaBody, ok = true) {
  recordAiCall(AI_CALLS_FILE, {
    provider: 'ollama',
    model: PERSONA_MODEL,
    purpose,
    ok,
    ...ollamaUsage(ollamaBody),
  });
}
const PING_TIMEOUT_MS = 3000;

// openclaw CLI calls can take 30s-several minutes under memory pressure
// (each spawns a Node process that re-resolves the full skill/tool prompt).
// Poll on a slow interval in the background and serve a cache — never
// shell out on the request path, or dashboard polling would pile up
// concurrent `openclaw` processes and make the pressure worse.
const OPENCLAW_POLL_INTERVAL_MS = 60000;
const OPENCLAW_CLI_TIMEOUT_MS = 45000;
const CLOUD_PROVIDERS = new Set(['google', 'openai', 'anthropic']);
// server.js runs as an NSSM/Windows service under LocalSystem, whose PATH
// doesn't include the user's npm global bin dir — the openclaw shim has to
// be addressed by full path rather than relying on PATH resolution.
// The person this install belongs to. Under LocalSystem os.homedir() is the
// system profile, so the install script writes OPERATOR_HOME into .env.
const OPENCLAW_HOME = process.env.OPERATOR_HOME || require('os').homedir();
const OPERATOR_NAME = process.env.OPERATOR_NAME || 'Operator';
// Resolve an absolute openclaw path so the poller does NOT depend on the
// process's PATH — a service/pm2 daemon inherits a PATH that omits the user's
// npm/nvm global bin, so a bare 'openclaw' silently fails and the tile goes
// stale. resolveOpenclawBin probes the global-bin dirs and falls back to PATH.
const OPENCLAW_BIN = resolveOpenclawBin({ home: OPENCLAW_HOME });
// LocalSystem's own $HOME/$USERPROFILE isn't the operator's profile, so point the
// CLI at the real config/state explicitly rather than letting it resolve
// (and silently operate on) the wrong home directory.
const OPENCLAW_ENV = Object.assign({}, process.env, {
  USERPROFILE: OPENCLAW_HOME,
  HOME: OPENCLAW_HOME,
  OPENCLAW_STATE_DIR: path.join(OPENCLAW_HOME, '.openclaw'),
  OPENCLAW_CONFIG_PATH: path.join(OPENCLAW_HOME, '.openclaw', 'openclaw.json'),
});

// Initialize ReBAC Engine and Seed Permission Nodes & Relations
const rebac = new ReBACEngine();

// Nodes
rebac.addNode('user:sriad', 'User', { name: 'Sriad' });
rebac.addNode('user:drisyon', 'User', { name: 'Drisyon AI' });
rebac.addNode('team:opscore', 'Team', { name: 'Ops Core Team' });
rebac.addNode('role:admin', 'Role', { action: '*' });
rebac.addNode('perm:ping', 'Permission', { action: 'ping:execute' });
rebac.addNode('perm:dispatch', 'Permission', { action: 'dispatch:run' });
rebac.addNode('perm:chat', 'Permission', { action: 'chat:interact' });
rebac.addNode('perm:memory_store', 'Permission', { action: 'memory:store' });
rebac.addNode('perm:memory_read', 'Permission', { action: 'memory:read' });
rebac.addNode('resource:ollama_cluster', 'Resource', { name: 'Ollama Cluster' });
rebac.addNode('resource:agent_runner', 'Resource', { name: 'Agent Runner' });
rebac.addNode('resource:telemetry_feed', 'Resource', { name: 'Telemetry Feed' });
rebac.addNode('resource:memory_engine', 'Resource', { name: 'Memory Engine' });

// Edges
rebac.addEdge('user:sriad', 'MEMBER_OF', 'team:opscore');
rebac.addEdge('user:drisyon', 'MEMBER_OF', 'team:opscore');
rebac.addEdge('team:opscore', 'GRANTED', 'role:admin');
rebac.addEdge('role:admin', 'INCLUDES', 'perm:ping');
rebac.addEdge('role:admin', 'INCLUDES', 'perm:dispatch');
rebac.addEdge('role:admin', 'INCLUDES', 'perm:chat');
rebac.addEdge('role:admin', 'INCLUDES', 'perm:memory_store');
rebac.addEdge('role:admin', 'INCLUDES', 'perm:memory_read');
rebac.addEdge('perm:ping', 'APPLIES_TO', 'resource:ollama_cluster');
rebac.addEdge('perm:chat', 'APPLIES_TO', 'resource:ollama_cluster');
rebac.addEdge('perm:dispatch', 'APPLIES_TO', 'resource:agent_runner');
rebac.addEdge('perm:memory_store', 'APPLIES_TO', 'resource:memory_engine');
rebac.addEdge('perm:memory_read', 'APPLIES_TO', 'resource:memory_engine');
rebac.addEdge('team:opscore', 'OWNER_OF', 'resource:telemetry_feed');

// The ReBAC actor is the portal's tenant (identity.js): a person's name or a
// remote x-rebac-actor header can no longer pick another tenant.
function getReqUserNode(req) {
  return tenantActorOf(req);
}

const { isServable } = require('./static-policy');
const secretScan = require('./secret-scan');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveJsonFile(res, filePath, emptyValue) {
  fs.readFile(filePath, 'utf8', (err, data) => {
    if (err) {
      return sendJson(res, 200, emptyValue);
    }
    try {
      // PowerShell 5.1 Out-File -Encoding utf8 emits a BOM; JSON.parse rejects it.
      const parsed = JSON.parse(data.replace(/^\ufeff/, ''));
      sendJson(res, 200, parsed);
    } catch (parseErr) {
      sendJson(res, 200, emptyValue);
    }
  });
}

function serveStaticFile(req, res) {
  let urlPath = req.url.split('?')[0];
  const isDrisyon = PORT == 8788 || process.env.STRICT_TENANT_ISOLATION === 'true';
  if (urlPath === '/') urlPath = isDrisyon ? '/drisyon.html' : '/index.html';
  if (urlPath === '/drisyon' || urlPath === '/portal') urlPath = '/drisyon.html';
  if (urlPath === '/wiki') urlPath = '/wiki.html';
  if (urlPath === '/team') urlPath = '/team.html';
  if (urlPath === '/costing') urlPath = '/costing.html';
  if (urlPath === '/invoicing') urlPath = '/invoicing.html';
  // /agents is the Ask page for everyone (ask.html); the full page is the
  // admin Ops console at /agents/ops.
  if (urlPath === '/agents' || urlPath === '/agents/ask') urlPath = '/ask.html';
  if (urlPath === '/agents/ops') urlPath = '/agents.html';
  if (urlPath === '/context') urlPath = '/context.html';
  if (urlPath === '/architecture') urlPath = '/architecture.html';
  if (urlPath === '/evals') urlPath = '/evals.html';
  if (urlPath === '/cockpit') urlPath = '/cockpit.html';
  if (urlPath === '/onboarding' || urlPath === '/welcome') urlPath = '/onboarding.html';
  if (urlPath === '/spec') urlPath = '/spec.html';

  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch (_) {
    decoded = null;
  }
  if (!decoded || !isServable(decoded)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  const filePath = path.join(DASHBOARD_DIR, decoded);

  if (!filePath.startsWith(DASHBOARD_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found: ' + urlPath);
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    });
    res.end(data);
  });
}

function handlePing(req, res) {
  // ReBAC Graph Authorization check
  const auth = rebac.canAccess('user:sriad', 'ping:execute', 'resource:ollama_cluster');
  if (!auth.authorized) {
    return sendJson(res, 403, { ok: false, error: 'ReBAC authorization denied', path: auth.path });
  }

  const start = Date.now();
  const timer = setTimeout(() => {
    apiReq.destroy();
    sendJson(res, 200, {
      ok: false,
      error: 'timeout',
      latencyMs: Date.now() - start,
      rebacPath: auth.path,
    });
  }, PING_TIMEOUT_MS);

  const apiReq = http.get(
    { host: OLLAMA_HOST, port: OLLAMA_PORT, path: '/api/tags', timeout: PING_TIMEOUT_MS },
    (apiRes) => {
      let body = '';
      apiRes.on('data', (chunk) => {
        body += chunk;
      });
      apiRes.on('end', () => {
        clearTimeout(timer);
        const latencyMs = Date.now() - start;
        try {
          const parsed = JSON.parse(body);
          const models = (parsed.models || []).map((m) => m.name);
          sendJson(res, 200, {
            ok: true,
            latencyMs,
            statusCode: apiRes.statusCode,
            models,
            rebacPath: auth.path,
          });
        } catch (e) {
          sendJson(res, 200, {
            ok: apiRes.statusCode === 200,
            latencyMs,
            statusCode: apiRes.statusCode,
            models: [],
            rebacPath: auth.path,
          });
        }
      });
    }
  );

  apiReq.on('error', () => {
    clearTimeout(timer);
    sendJson(res, 200, {
      ok: false,
      error: 'connection_failed',
      latencyMs: Date.now() - start,
      rebacPath: auth.path,
    });
  });
}

let openclawCache = { ok: false, error: 'not_polled_yet', updatedAt: null };
let openclawPollInFlight = false;

function runOpenclaw(args) {
  return new Promise((resolve, reject) => {
    execFile(
      OPENCLAW_BIN,
      args,
      {
        timeout: OPENCLAW_CLI_TIMEOUT_MS,
        windowsHide: true,
        shell: true,
        env: OPENCLAW_ENV,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err) return reject(err);
        // CLI prints occasional non-JSON notice lines before the JSON payload.
        const jsonStart = stdout.indexOf('{');
        const jsonStart2 = stdout.indexOf('[');
        const start =
          jsonStart === -1
            ? jsonStart2
            : jsonStart2 === -1
              ? jsonStart
              : Math.min(jsonStart, jsonStart2);
        if (start === -1) return reject(new Error('no JSON in output'));
        try {
          resolve(JSON.parse(stdout.slice(start)));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

function summarizeTokenUsage(sessions) {
  const usage = {
    local: { tokens: 0, sessions: 0, models: {} },
    cloud: { tokens: 0, sessions: 0, models: {} },
  };
  for (const s of sessions) {
    const bucket = CLOUD_PROVIDERS.has(s.modelProvider) ? usage.cloud : usage.local;
    bucket.sessions += 1;
    const tokens = typeof s.totalTokens === 'number' ? s.totalTokens : 0;
    bucket.tokens += tokens;
    const key = s.model || 'unknown';
    bucket.models[key] = (bucket.models[key] || 0) + tokens;
  }
  return usage;
}

async function pollOpenclawStatus() {
  if (openclawPollInFlight) return;
  openclawPollInFlight = true;
  try {
    const sessionsResult = await runOpenclaw(['sessions', '--all-agents', '--json']);

    const sessions = sessionsResult.sessions || [];
    // OpenClaw 2026.12.x removed the `tasks` CLI command; avoid failing the
    // whole status poll with `OpenClaw does not know the command "tasks"`.
    const tasks = [];
    const pending = tasks.filter((t) => t.status === 'queued' || t.status === 'running');

    // A session "reset" is a fresh sessionId taking over an existing
    // conversation slot (agent:main:main, etc.) rather than the very
    // first session ever created for it.
    const resets = sessions.filter(
      (s) => s.sessionStartedAt && s.updatedAt && s.sessionStartedAt !== s.updatedAt
    ).length;

    openclawCache = {
      ok: true,
      updatedAt: Date.now(),
      tokenUsage: summarizeTokenUsage(sessions),
      sessions: sessions.map((s) => ({
        key: s.key,
        model: s.model,
        modelProvider: s.modelProvider,
        totalTokens: s.totalTokens,
        contextTokens: s.contextTokens,
        sessionStartedAt: s.sessionStartedAt,
        lastInteractionAt: s.lastInteractionAt || s.updatedAt,
        abortedLastRun: !!s.abortedLastRun,
      })),
      sessionResets: resets,
      pendingTasks: pending.map((t) => ({
        taskId: t.taskId,
        task: t.task,
        status: t.status,
        createdAt: t.createdAt,
        startedAt: t.startedAt,
      })),
      pendingCount: pending.length,
      recentTasks: tasks.slice(0, 10).map((t) => ({
        taskId: t.taskId,
        task: t.task,
        status: t.status,
        createdAt: t.createdAt,
        endedAt: t.endedAt,
        error: t.error || null,
      })),
    };
    fs.writeFile(OPENCLAW_CACHE_FILE, JSON.stringify(openclawCache), () => {});
  } catch (err) {
    openclawCache = { ...openclawCache, ok: false, error: err.message, erroredAt: Date.now() };
    // Surface poll failures instead of swallowing them: a silently-failing
    // poll leaves the tile stale with no trace, which is what masked the
    // bare-bin resolution bug.
    console.error('[openclaw poll] failed:', err.message);
    try {
      fs.writeFile(OPENCLAW_CACHE_FILE, JSON.stringify(openclawCache), () => {});
    } catch (_) {
      /* best-effort */
    }
  } finally {
    openclawPollInFlight = false;
  }
}

// Seed from last on-disk cache immediately, then poll on an interval.
fs.readFile(OPENCLAW_CACHE_FILE, 'utf8', (err, data) => {
  if (!err) {
    try {
      openclawCache = JSON.parse(data);
    } catch (parseErr) {
      /* keep default */
    }
  }
});
pollOpenclawStatus();
setInterval(pollOpenclawStatus, OPENCLAW_POLL_INTERVAL_MS);

const MAX_TASK_BODY_BYTES = 10 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', async () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('bad JSON'));
      }
    });
  });
}

const TASK_AUDIT_LOG = path.join(DASHBOARD_DIR, 'logs', 'task-audit.jsonl');

function recordTaskTransitionAudit(taskId, task, newStatus, actor) {
  const entry = {
    timestamp: new Date().toISOString(),
    taskId: taskId || (task && task.id),
    title: (task && (task.task || task.title)) || taskId,
    status: newStatus,
    actor: actor || 'user:operator',
    decisionRights:
      newStatus === 'human_review'
        ? 'sovereign'
        : newStatus === 'planning'
          ? 'copilot'
          : 'autonomous',
  };

  fs.appendFile(TASK_AUDIT_LOG, JSON.stringify(entry) + '\n', (err) => {
    if (err) console.error('Failed to append task audit log:', err.message);
  });

  // If entering Sovereign Review, trigger alert webhook (e.g. n8n)
  if (newStatus === 'human_review') {
    const alertPayload = {
      event: 'sovereign_review_required',
      taskId: entry.taskId,
      title: entry.title,
      timestamp: entry.timestamp,
      actor: entry.actor,
      url: 'http://127.0.0.1:8787/#kanban',
    };
    const webhookUrl =
      process.env.N8N_ALERT_WEBHOOK_URL || 'http://127.0.0.1:5678/webhook/sovereign-alert';
    try {
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(alertPayload),
        signal: AbortSignal.timeout(1500),
      }).catch(() => {});
    } catch {}
  }
}

// Task Board. With team-store on, the shared board in Supabase (create with
// POST /api/tasks, move with PATCH /api/tasks/<id>); otherwise, or if the
// team board can't be reached, the read-only 04_internal/TASKS.md.
function handleTasks(req, res) {
  const tasksFile = resolveTasksFile(DASHBOARD_DIR);
  const enrichColumns = (columns) => {
    let runs = [];
    try {
      runs = readRuns(RUNS_FILE, 500).runs || [];
    } catch (_) {
      runs = [];
    }
    const enriched = attachRunsToColumns(columns, runs);
    return { columns: enriched, unlinkedRuns: unlinkedRunsSummary(runs, enriched, 12) };
  };
  const readLocal = (note) => {
    fs.readFile(tasksFile, 'utf8', (err, data) => {
      if (err) {
        const empty = enrichColumns({ backlog: [], in_progress: [], done: [] });
        return sendJson(res, 200, {
          ok: false,
          error: 'TASKS.md not found',
          ...empty,
        });
      }
      try {
        const enriched = enrichColumns(parseTasksMd(data));
        sendJson(res, 200, {
          ok: true,
          source: 'local',
          file: tasksFile,
          ...(note ? { note } : {}),
          ...enriched,
        });
      } catch (e) {
        sendJson(res, 500, { ok: false, error: e.message });
      }
    });
  };

  const id = req.url.split('?')[0].split('/')[3];

  if (req.method === 'GET') {
    if (id === 'audit') {
      return fs.readFile(TASK_AUDIT_LOG, 'utf8', (err, data) => {
        if (err) return sendJson(res, 200, { ok: true, audit: [] });
        const entries = data
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch {
              return null;
            }
          })
          .filter(Boolean)
          .reverse()
          .slice(0, 50);
        return sendJson(res, 200, { ok: true, audit: entries });
      });
    }
    if (!id) {
      if (!teamStore) return readLocal();
      teamStore
        .teamTasks()
        .then((body) => sendJson(res, 200, { ...body, ...enrichColumns(body.columns || {}) }))
        .catch((err) => readLocal(`team board unavailable: ${err.message}`));
      return;
    }
  }

  const actor =
    tenantActorOf(req);

  if (req.method === 'POST' && !id) {
    readJsonBody(req, MAX_TASK_BODY_BYTES)
      .then((input) => {
        const v = validateNewTask(input);
        if (!v.ok) return sendJson(res, 400, { ok: false, error: v.error });
        if (teamStore) {
          return teamStore.createTask(v.task).then((task) => {
            recordTaskTransitionAudit(task.id, task, task.status, actor);
            return sendJson(res, 201, { ok: true, task });
          });
        }
        try {
          const task = addLocalTask(tasksFile, v.task);
          recordTaskTransitionAudit(task.id, task, task.status, actor);
          return sendJson(res, 201, { ok: true, source: 'local', task });
        } catch (e) {
          return sendJson(res, 500, { ok: false, error: e.message });
        }
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    return;
  }
  if (req.method === 'PATCH' && id && id !== 'audit') {
    readJsonBody(req, MAX_TASK_BODY_BYTES)
      .then((input) => {
        if (!validateStatus(input.status))
          return sendJson(res, 400, {
            ok: false,
            error:
              'status must be one of: intake, planning, in_execution, verification, human_review, done, backlog, in_progress',
          });
        // run_id: optional, Supabase-backed board only (local TASKS.md has
        // no equivalent field). Omit it to leave an existing run_id as is.
        let runId;
        if (input.run_id !== undefined) {
          if (typeof input.run_id !== 'string' || !input.run_id.trim() || input.run_id.length > 100) {
            return sendJson(res, 400, { ok: false, error: 'run_id must be a non-empty string, at most 100 characters' });
          }
          runId = input.run_id.trim();
        }
        if (teamStore) {
          if (!UUID_RE.test(id))
            return sendJson(res, 400, { ok: false, error: 'task id must be a UUID' });
          return teamStore.moveTask(id, input.status, runId).then((task) => {
            if (task) recordTaskTransitionAudit(id, task, input.status, actor);
            return task
              ? sendJson(res, 200, { ok: true, task })
              : sendJson(res, 404, { ok: false, error: 'no such task on your team board' });
          });
        }
        try {
          const task = moveLocalTask(tasksFile, id, input.status);
          if (task) recordTaskTransitionAudit(id, task, input.status, actor);
          return task
            ? sendJson(res, 200, { ok: true, source: 'local', task })
            : sendJson(res, 404, { ok: false, error: `no such task found: ${id}` });
        } catch (e) {
          return sendJson(res, 500, { ok: false, error: e.message });
        }
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    return;
  }
  return sendJson(res, 405, {
    ok: false,
    error: 'use GET, POST /api/tasks or PATCH /api/tasks/<id>',
  });
}

// Costs tab: what the AI cost in the last ?days (1-90, default 7), from the
// local ledger or, with ?scope=team, the team's; plus advice on cutting it.
const {
  summarizeCalls,
  paidCallsSince,
  autoStats,
  advice,
  fromTeamRow,
} = require('./team-store/costs');
const MAX_COST_DAYS = 90;
function computeCosts(days, wantTeam) {
  const auto = autoStats(readRuns(RUNS_FILE, 1000).runs || []);
  const midnight = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const build = (source, calls, limits, note) => {
    const summary = summarizeCalls(calls, { days });
    const paidCallsToday = paidCallsSince(calls, midnight);
    // The hard cap on paid agent runs (dispatch-cap.js), as the next paid
    // dispatch would see it.
    const capNow = checkDispatchCap({
      agent: 'claude',
      runs: readRuns(RUNS_FILE, 5000).runs || [],
      pending: pendingPaidRuns,
      cap: dispatchSettings.cap(),
    });
    const paidRunsToday = { used: capNow.used, cap: capNow.cap, blocked: !capNow.ok };
    return {
      ok: true,
      source,
      days,
      summary,
      auto,
      limits,
      paidCallsToday,
      paidRunsToday,
      advice: advice({
        summary,
        auto,
        limits,
        paidCallsToday,
        localFirstEnabled: process.env.DISPATCH_LOCAL_FIRST === 'true',
      }),
      ...(note ? { note } : {}),
    };
  };
  const local = (note) => build('local', readCalls(AI_CALLS_FILE), null, note);
  if (!teamStore || !wantTeam) return Promise.resolve(local());
  return Promise.all([teamStore.teamCalls(days), teamStore.teamLimits()])
    .then(([rows, limits]) => build('team', rows.map(fromTeamRow), limits))
    .catch((err) => local(`team costs unavailable: ${err.message}`));
}

function handleCosts(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const days = Math.min(MAX_COST_DAYS, Math.max(1, Number(url.searchParams.get('days')) || 7));
  computeCosts(days, url.searchParams.get('scope') === 'team')
    .then((body) => sendJson(res, 200, body))
    .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
}

// Weekly digest text: the team's view when team sync is on, else this
// machine's.
const { buildDigest } = require('./digest');
const DIGEST_DAYS = 7;
function handleDigest(req, res) {
  const since = Date.now() - DIGEST_DAYS * 24 * 60 * 60 * 1000;
  const recent = (runs) => runs.filter((r) => Date.parse(r.started_at) >= since);
  const runsP = teamStore
    ? teamStore
        .teamRuns()
        .then((b) => b.runs)
        .catch(() => readRuns(RUNS_FILE, 1000).runs || [])
    : Promise.resolve(readRuns(RUNS_FILE, 1000).runs || []);
  Promise.all([computeCosts(DIGEST_DAYS, true), runsP])
    .then(([costs, runs]) =>
      sendJson(res, 200, { ok: true, text: buildDigest({ costs, runs: recent(runs) }) })
    )
    .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
}

function listAvailableRepos() {
  const dirs = [
    DASHBOARD_DIR,
    PROJECTS_DIR,
    path.resolve(DASHBOARD_DIR, '..'),
    path.resolve(STACK_ROOT, 'tools'),
  ];
  const repos = new Map();
  repos.set(path.basename(DASHBOARD_DIR), DASHBOARD_DIR);

  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    try {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory() && !ent.name.includes('--') && !ent.name.startsWith('.')) {
          const fullPath = path.join(d, ent.name);
          if (fs.existsSync(path.join(fullPath, '.git'))) {
            repos.set(ent.name, fullPath);
          }
        }
      }
    } catch (_) {}
  }
  return Array.from(repos.entries()).map(([name, repoPath]) => ({ name, path: repoPath }));
}

// Validate a dispatch request and start it. Shared by /api/dispatch/run (the
// issue poller, scripts) and the Agents page's "Run now"; resolves to
// { status, body } for the caller to send.
// ctx.by is set by the server from the signed-in person, never from the body.
async function startDispatch(payload, ctx = {}) {
  payload = payload || {};
  // followUpOf: continue a finished claude run (followup.js) - same repo and
  // branch, its session resumed. The repo/branch/agent come from that run.
  let followUp = null;
  if (payload.followUpOf != null) {
    followUp = resolveFollowUp({
      runs: readRuns(RUNS_FILE, 5000).runs || [],
      runId: String(payload.followUpOf),
      resolveRepo: (name) => resolveRepoPath(name),
    });
    if (!followUp.ok) return { status: 400, body: { ok: false, error: followUp.error } };
    const branchOverride =
      payload.approvePlan === true &&
      typeof payload.branchOverride === 'string' &&
      /^[a-zA-Z0-9._/-]+$/.test(payload.branchOverride)
        ? payload.branchOverride
        : null;
    payload = {
      ...payload,
      agent: followUp.agent || 'claude',
      repo: followUp.repo,
      branch: branchOverride || followUp.branch,
      readOnly: false,
    };
  }
  // The request kind (request-kinds.js). A follow-up keeps its thread's kind;
  // only approving a plan turns a `plan` thread into a `change`.
  const parentRun = followUp
    ? (readRuns(RUNS_FILE, 5000).runs || []).find((r) => r.id === followUp.parent) || {}
    : null;
  const approvePlan = Boolean(followUp && payload.approvePlan === true && parentRun.kind === 'plan');
  if (payload.approvePlan === true && !approvePlan) {
    return { status: 400, body: { ok: false, error: 'only a finished plan can be approved' } };
  }
  const kind = requestKinds.resolveKind({
    requested: payload.kind,
    parentKind: parentRun ? parentRun.kind : null,
    approvePlan,
    followUp: Boolean(followUp),
  });
  // A new change starts as a free plan by the local agent; the helper the
  // person picked is kept (`helper`) and does the approved change.
  let helper = null;
  if (!followUp && kind === 'plan') {
    helper = payload.agent;
    payload = { ...payload, agent: 'hermes' };
  } else if (approvePlan) {
    helper = parentRun.helper || 'hermes';
    payload = { ...payload, agent: helper };
  } else if (parentRun && parentRun.helper) {
    helper = parentRun.helper;
  }
  // The person switched helper mid-conversation (Ask page): Expert (claude)
  // or Free (hermes). The new helper starts fresh on the same branch (the
  // follow-up carries the recap); the teammate mode still applies.
  if (followUp) {
    const sw = switchedHelper({ agent: payload.agent, helper, switchTo: payload.switchTo });
    payload = { ...payload, agent: sw.agent };
    helper = sw.helper;
  }
  // Another kind or agent than the parent: its session cannot be resumed.
  if (followUp && (approvePlan || payload.agent !== followUp.agent)) followUp = { ...followUp, session: null };
  const { repo, branch, task, issueRepo, issueNumber, taskId } = payload;
  // DISPATCH_LOCAL_FIRST=true: a claude request runs as `auto` - the local
  // agent first, claude only if the repo's tests fail (agent-dispatch.sh).
  const agent =
    !followUp && payload.agent === 'claude' && process.env.DISPATCH_LOCAL_FIRST === 'true'
      ? 'auto'
      : payload.agent;
  const allowedAgents = new Set([
    'claude',
    'codex',
    'agy',
    'hermes',
    'noop',
    'auto',
    'mantis',
    'openhands',
  ]);
  if (!allowedAgents.has(agent))
    return { status: 400, body: { ok: false, error: `unknown agent: ${agent}` } };
  if (typeof repo !== 'string' || !/^[a-zA-Z0-9._-]+$/.test(repo)) {
    return { status: 400, body: { ok: false, error: 'repo must be a plain directory name' } };
  }
  // P0.6: on the Drisyon portal only repos an admin added there may run.
  const repoPath = IS_DRISYON_PORTAL ? repoRegistry.resolve(repo) : resolveRepoPath(repo);
  if (!repoPath || !fs.existsSync(path.join(repoPath, '.git'))) {
    return { status: 400, body: { ok: false, error: `not a known repo: ${repo}` } };
  }
  if (typeof task !== 'string' || !task.trim())
    return { status: 400, body: { ok: false, error: 'task text is required' } };
  // readOnly: a review. Only agents whose tools this server can lock down
  // may run it; with edits and commits denied, the safety filter's
  // destructive-command check has nothing to guard.
  const readOnly = payload.readOnly === true;
  if (readOnly && !READ_ONLY_AGENTS.has(agent)) {
    return {
      status: 400,
      body: { ok: false, error: `readOnly runs support only: ${[...READ_ONLY_AGENTS].join(', ')}` },
    };
  }
  const safetyCheck = readOnly ? { ok: true } : validateDispatchSafety(task, payload);
  if (!safetyCheck.ok) return { status: 400, body: safetyCheck };
  // The run's approval level. A follow-up never gets more than the run it continues.
  if (payload.level != null && !approvalLevels.parseLevel(payload.level)) {
    return {
      status: 400,
      body: { ok: false, error: `level is one of: ${approvalLevels.LEVELS.join(', ')}` },
    };
  }
  // A plan's `review` level must not cap the change it approves.
  const parentLevel = followUp && !approvePlan ? parentRun.level || 'auto' : null;
  // Read-only kinds always run at `review` (claude: read tools only).
  const level = requestKinds.isReadOnlyKind(kind)
    ? 'review'
    : approvalLevels.effectiveLevel({
        requested: payload.level,
        readOnly,
        parentLevel,
        fallback: process.env.DISPATCH_DEFAULT_LEVEL || 'auto',
      });
  const reviewBase =
    readOnly &&
    typeof payload.reviewBase === 'string' &&
    /^[A-Za-z0-9._/-]+$/.test(payload.reviewBase)
      ? payload.reviewBase
      : null;
  const specialist =
    payload.specialist == null || payload.specialist === '' ? null : payload.specialist;
  if (specialist !== null && !specialists.get(specialist)) {
    return {
      status: 400,
      body: { ok: false, error: 'unknown specialist (see /api/agents/specialists)' },
    };
  }
  let routing = null;
  if (agent === 'auto' || payload.autoRoute === true) {
    routing = classifyTaskDifficulty(task, { files: payload.files, worktree: repoPath });
  }
  try {
    const result = await spawnAgentDispatch({
      agent,
      repo,
      repoPath,
      branch,
      task,
      readOnly,
      specialist,
      level,
      reviewBase,
      ...(followUp ? { resumeSession: followUp.session, parentRun: followUp.parent } : {}),
      canAsk: payload.canAsk === true && !readOnly,
      by: ctx.by || null,
      kind,
      isKindFollowUp: Boolean(followUp && !approvePlan),
      helper,
      issueRepo: typeof issueRepo === 'string' ? issueRepo : null,
      issueNumber: typeof issueNumber === 'number' ? issueNumber : null,
      taskId: typeof taskId === 'string' ? taskId : null,
    });
    return {
      status: 202,
      body: {
        ok: true,
        ...result,
        ...(routing
          ? {
              routing: {
                tier: routing.tier,
                agent: routing.agent,
                score: routing.score,
                reason: routing.reason,
              },
            }
          : {}),
        note: 'started; poll /api/runs for completion',
      },
    };
  } catch (err) {
    return {
      status: err.status || 500,
      body: { ok: false, error: err.status ? err.message : `dispatch failed: ${err.message}` },
    };
  }
}

function resolveRepoPath(repo) {
  if (repo === path.basename(DASHBOARD_DIR) || repo === '.') return DASHBOARD_DIR;
  // Repos added on the Agents page (local folders, clones) come first.
  const registered = repoRegistry.resolve(repo);
  if (registered) return registered;
  const repos = listAvailableRepos();
  const match = repos.find((r) => r.name === repo);
  if (match) return match.path;
  return path.resolve(PROJECTS_DIR, repo);
}

// Read-only runs (PR reviews) use the `review` level in approval-levels.js:
// Read, Glob and Grep only, by exact name. Only these agents can be locked down so.
const READ_ONLY_AGENTS = new Set(['claude', 'noop']);

// Paid runs this server started, kept until their start line is surely in
// RUNS_FILE (dispatch-cap.js counts both, de-duplicated by run id).
// The cap: an admin's choice on the Agents page (logs/dispatch-settings.json)
// else DISPATCH_DAILY_PAID_RUNS.
const dispatchSettings = require('./dispatch-settings').createDispatchSettings({
  file: portalScope.portalFile(path.join(DASHBOARD_DIR, 'logs', 'dispatch-settings.json'), PORTAL),
  envCap: parseCap(process.env.DISPATCH_DAILY_PAID_RUNS),
});
// What teammates' runs may do (teammate-mode.js): an admin's choice on the
// Agents page (logs/teammate-mode.json), else TEAMMATE_RUN_MODE.
const teammateMode = require('./teammate-mode');
const teammateModeSetting = teammateMode.createTeammateModeSetting({
  file: portalScope.portalFile(path.join(DASHBOARD_DIR, 'logs', 'teammate-mode.json'), PORTAL),
  envMode: process.env.TEAMMATE_RUN_MODE,
});
const isAdminAuthor = (by) => {
  const author = identity.runAuthor(by);
  return identity.isAdminUser({ local: author === 'local operator', user: author, adminUsers: ADMIN_USERS });
};
let pendingPaidRuns = [];

// Admin = someone at this Mac (local request, no tunnel) or a signed-in user
// named in ADMIN_USERS (default: the dashboard login, AUTH_USERNAME, or Cloudflare Access allowed emails).
// No fallback to the shared login or Access's allow-list (identity.js); with
// ADMIN_USERS unset, only requests at this Mac are admin.
const ADMIN_USERS = identity.parseAdminUsers(process.env.ADMIN_USERS);
if (!ADMIN_USERS.length) console.warn('ADMIN_USERS is not set: only requests at this Mac are admin.');
function isAdmin(req) {
  return identity.isAdminUser({
    local: !accessGate.requiresAccess(req),
    user: req.sessionUser,
    adminUsers: ADMIN_USERS,
  });
}
const actorOf = (req) => req.sessionUser || 'local operator';

// Agents page (/agents): runs, issue queue, live logs, "give an agent a task".
// Repos are the issue poller's: POLLER_REPOS (owner/name=path,...) or origin.
function pollerRepos() {
  if (process.env.POLLER_REPOS) {
    return process.env.POLLER_REPOS.split(',')
      .map((s) => s.trim().split('=')[0])
      .filter(Boolean);
  }
  try {
    const url = require('child_process')
      .execFileSync('git', ['remote', 'get-url', 'origin'], {
        cwd: DASHBOARD_DIR,
        encoding: 'utf8',
        timeout: 5000,
      })
      .trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/);
    return m ? [m[1]] : [];
  } catch (_) {
    return [];
  }
}
// Suggests specialists for a task as you type (local embeddings, free).
// A small local model re-ranks the shortlist (SPECIALIST_SUGGEST_MODEL, 'off'
// to skip); local Ollama calls are exempt from the paid caps.
const { createSuggester, ollamaReranker } = require('./specialist-suggest');
const SUGGEST_MODEL = process.env.SPECIALIST_SUGGEST_MODEL || 'gemma3:4b';
const specialistSuggester = createSuggester({
  specialists,
  embedder,
  cosine: require('./embeddings').cosine,
  rerank:
    SUGGEST_MODEL === 'off'
      ? null
      : ollamaReranker({
          host: OLLAMA_HOST,
          port: OLLAMA_PORT,
          model: SUGGEST_MODEL,
          record: (call) => recordAiCall(AI_CALLS_FILE, call),
        }),
});
setTimeout(
  () =>
    specialistSuggester
      .warm()
      .then(() => specialistRecommender && specialistRecommender.recommend())
      .catch(() => {}),
  5000
).unref();
// "Recommended for you": this machine's specialist usage + memory/tasks.
const specialistRecommender = require('./specialist-recommend').createRecommender({
  specialists,
  suggester: specialistSuggester,
  readRuns: () => readRuns(RUNS_FILE, 2000).runs || [],
  readMemories: () => memory.episodicMemory || [],
});
// Repos agents may work on: built-ins (listAvailableRepos) plus local folders
// and clones an admin added on the Agents page (logs/repos.json).
const repoRegistry = require('./repo-registry').createRepoRegistry({
  file: portalScope.portalFile(path.join(DASHBOARD_DIR, 'logs', 'repos.json'), PORTAL),
  cloneDir: process.env.AGENT_REPOS_DIR || path.join(require('os').homedir(), 'agent-repos'),
  // P0.6: the Drisyon portal offers only repos an admin added there, never
  // this Mac's own folders.
  builtins: () => (IS_DRISYON_PORTAL ? [] : listAvailableRepos()),
});
// Approval levels and cards (OMB-1..4): what a run may do unasked, and the
// Allow/Deny cards for the rest. approval-levels.js, approvals.js, approvals-api.js.
const approvalLevels = require('./approval-levels');
const approvals = require('./approvals').createApprovals({
  file: path.join(DASHBOARD_DIR, 'logs', 'always-allow.json'),
  timeoutMs: Number(process.env.APPROVAL_TIMEOUT_MS) || undefined,
});
const approvalsApi = require('./approvals-api').createApprovalsApi({
  store: approvals,
  isLocal: (req) => !accessGate.requiresAccess(req),
  isAdmin,
  actorOf,
});
const freefallBridge = require('./freefall-bridge').createFreefallBridge({
  isAdmin,
});
const runChanges = require('./run-changes').createRunChanges();
const agentsApi = require('./agents-api').createAgentsApi({
  runsFile: RUNS_FILE,
  stateFile: path.join(DASHBOARD_DIR, 'logs', 'issue-poller-state.json'),
  readRuns,
  capNow: (runs) =>
    checkDispatchCap({
      agent: 'claude',
      runs,
      pending: pendingPaidRuns,
      cap: dispatchSettings.cap(),
    }),
  // The issue poller dispatches to the team portal only.
  repos: IS_DRISYON_PORTAL ? [] : pollerRepos(),
  settings: dispatchSettings,
  teammateModeSetting,
  // Ask page: answer / document / change guess by a local model
  // (REQUEST_KIND_MODEL, default the suggester's model; `off` = keywords only).
  classifyKind: requestKinds.createKindClassifier({
    ask:
      (process.env.REQUEST_KIND_MODEL || SUGGEST_MODEL) === 'off'
        ? null
        : requestKinds.ollamaKindAsker({
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: process.env.REQUEST_KIND_MODEL || SUGGEST_MODEL,
            record: (call) => recordAiCall(AI_CALLS_FILE, call),
          }),
  }),
  specialists,
  suggester: specialistSuggester,
  recommender: specialistRecommender,
  repoRegistry,
  // "Files changed" on the Ask page: diffs from a run's own worktree.
  runChanges,
  // "So far" + milestones (run-recap.js): git facts plus notes by a local
  // model (RECAP_MODEL, default the suggester's; `off` = facts only).
  draftActions: require('./draft-actions').createDraftActions(),
  // Ask page HITL workflow graph (LangGraph.js + node:sqlite checkpointer),
  // active only when USE_LANGGRAPH=true.
  workflowGraph: (() => {
    let saver = null;
    const dbFile = portalScope.portalFile(
      path.join(DASHBOARD_DIR, 'logs', 'langgraph-state.db'),
      PORTAL
    );
    return ({ onExecuteChange } = {}) => {
      if (!saver) {
        saver = require('./lib/langgraph/sqlite-checkpointer').createSqliteCheckpointer(dbFile);
      }
      return require('./lib/langgraph/ask-workflow-graph').createAskWorkflowGraph({
        checkpointer: saver,
        ...(onExecuteChange ? { runChange: onExecuteChange } : {}),
      });
    };
  })(),
  recaps: require('./run-recap').createRecaps({
    runsDir: path.dirname(RUNS_FILE),
    loadRuns: () => readRuns(RUNS_FILE, 5000).runs || [],
    resultOf: require('./followup').resultOf,
    runChanges,
    marksFile: portalScope.portalFile(path.join(DASHBOARD_DIR, 'logs', 'milestones.json'), PORTAL),
    ask:
      (process.env.RECAP_MODEL || SUGGEST_MODEL) === 'off'
        ? null
        : require('./run-recap').ollamaRecapAsker({
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            model: process.env.RECAP_MODEL || SUGGEST_MODEL,
            record: (call) => recordAiCall(AI_CALLS_FILE, call),
          }),
  }),
  dispatchRun: startDispatch,
  canFollowUp: (run) => followUpStatus(run).ok,
  queueFile: portalScope.portalFile(path.join(DASHBOARD_DIR, 'logs', 'agent-queue.json'), PORTAL),
  runControl: require('./run-control').createRunControl({
    runsDir: path.dirname(RUNS_FILE),
    loadRuns: () => readRuns(RUNS_FILE, 5000).runs || [],
  }),
  isAdmin,
  actorOf,
  github: process.env.GITHUB_TOKEN
    ? require('./orchestration/github-client').createGitHubClient({
        token: process.env.GITHUB_TOKEN,
      })
    : null,
});

// Queued messages go out when their agent finishes (agent-queue.js). Each
// portal ticks its own queue file over its own runs (P0.6).
setInterval(() => {
  agentsApi.tickQueue().catch((err) => console.error('queue tick failed:', err.message));
}, 5000).unref();

function spawnAgentDispatch({
  agent,
  repo,
  repoPath,
  branch,
  task,
  runId,
  readOnly = false,
  specialist = null,
  resumeSession = null,
  parentRun = null,
  level = null,
  reviewBase = null,
  canAsk = false,
  by = null,
  kind = null,
  isKindFollowUp = false,
  helper = null,
  issueRepo = null,
  issueNumber = null,
  taskId = null,
}) {
  // Every way to start an agent passes here: apply the teammate mode
  // (teammate-mode.js) to anyone who is not an admin.
  const gate = teammateMode.applyTeammateMode({ mode: teammateModeSetting.get(), admin: isAdminAuthor(by), agent });
  if (!gate.ok) return Promise.reject(Object.assign(new Error(gate.error), { status: gate.status }));
  if (gate.agent !== agent) {
    agent = gate.agent;
    resumeSession = null; // another agent's session cannot be resumed
  }
  const safeBranch = branch && /^[a-zA-Z0-9._/-]+$/.test(branch) ? branch : `agent/${Date.now()}`;
  const effectiveRunId =
    runId ||
    `${new Date()
      .toISOString()
      .replace(/[-:T.Z]/g, '')
      .slice(0, 14)}-${agent}-${Math.random().toString(36).slice(2, 8)}`;

  const now = Date.now();
  pendingPaidRuns = pendingPaidRuns.filter((p) => now - p.at < 24 * 60 * 60 * 1000);
  const cap = checkDispatchCap({
    agent,
    runs: readRuns(RUNS_FILE, 5000).runs || [],
    pending: pendingPaidRuns,
    cap: dispatchSettings.cap(),
    now,
  });
  if (!cap.ok) {
    return Promise.reject(Object.assign(new Error(cap.error), { status: 429, cap }));
  }
  if (cap.paid) pendingPaidRuns.push({ id: effectiveRunId, agent, at: now });

  // A review's output is posted on the PR (public for a public repo), so it
  // gets no team memories that it could quote back.
  return (readOnly || resumeSession ? Promise.resolve([]) : dispatchMemories(repo, task)).then(
    (memories) => {
      const tmpDir = path.join(DASHBOARD_DIR, 'logs', 'dispatch-prompts');
      fs.mkdirSync(tmpDir, { recursive: true });
      const promptFile = path.join(
        tmpDir,
        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`
      );
      // Order: task (its first 160 chars name the run), specialist role, memories.
      fs.writeFileSync(
        promptFile,
        buildDispatchPrompt(task + requestKinds.kindBlock(kind, { followUp: isKindFollowUp }) + specialists.roleBlock(specialist), memories, {
          precompactPreserver,
          runId: effectiveRunId,
          directionLayer,
          skillLoader,
          blackboard,
          projectId: repo,
          memoryEngine: memory,
        }),
        'utf8'
      );

      const scriptPath = path.resolve(DASHBOARD_DIR, 'orchestration', 'agent-dispatch.sh');
      const bashBin =
        process.env.DISPATCH_BASH_BIN ||
        (process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash');
      const isWin = process.platform === 'win32';
      const pathDirs = [
        path.dirname(process.execPath),
        path.join(OPENCLAW_HOME, '.local', 'bin'),
        isWin
          ? path.join(OPENCLAW_HOME, 'AppData', 'Roaming', 'npm')
          : path.join(OPENCLAW_HOME, '.npm-global', 'bin'),
        isWin
          ? path.join(OPENCLAW_HOME, 'AppData', 'Local', 'Programs', 'OpenAI', 'Codex', 'bin')
          : '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
        process.env.PATH || '',
      ].filter(Boolean);

      const dispatchEnv = Object.assign({}, process.env, {
        AGENT_RUNS_DIR: path.dirname(RUNS_FILE),
        AI_CALLS_FILE,
        PATH: pathDirs.join(path.delimiter),
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'safe.directory',
        GIT_CONFIG_VALUE_0: `${PROJECTS_DIR.replace(/\\/g, '/')}/*`,
        USERPROFILE: OPENCLAW_HOME,
        HOME: OPENCLAW_HOME,
      });
      // The run log records the task alone and the specialist's slug.
      dispatchEnv.AGENT_TASK_TITLE = String(task).slice(0, 160);
      if (specialist && specialists.get(specialist)) dispatchEnv.AGENT_SPECIALIST = specialist;
      else delete dispatchEnv.AGENT_SPECIALIST;
      if (issueRepo) dispatchEnv.AGENT_ISSUE_REPO = issueRepo;
      else delete dispatchEnv.AGENT_ISSUE_REPO;
      if (issueNumber != null) dispatchEnv.AGENT_ISSUE_NUMBER = String(issueNumber);
      else delete dispatchEnv.AGENT_ISSUE_NUMBER;
      if (taskId) dispatchEnv.AGENT_TASK_ID = taskId;
      else delete dispatchEnv.AGENT_TASK_ID;
      // Follow-ups: resume the earlier session; record which run this continues.
      if (resumeSession) dispatchEnv.AGENT_RESUME_SESSION = resumeSession;
      else delete dispatchEnv.AGENT_RESUME_SESSION;
      if (parentRun) dispatchEnv.AGENT_PARENT_RUN = parentRun;
      else delete dispatchEnv.AGENT_PARENT_RUN;
      // Page-started runs may end with "QUESTION: ..." (agent-dispatch.sh).
      if (canAsk) dispatchEnv.AGENT_CAN_ASK = '1';
      else delete dispatchEnv.AGENT_CAN_ASK;
      // Who asked and on which portal: recorded on the run's start line.
      dispatchEnv.AGENT_BY = identity.runAuthor(by);
      dispatchEnv.AGENT_PORTAL = PORTAL;
      // Agents never get messaging-bot credentials: with DISCORD_BOT_TOKEN in
      // the env, every Hermes run started a Discord gateway (and a fresh
      // read-only home failed with "Gateway draining: not_ready").
      for (const k of Object.keys(dispatchEnv)) {
        if (/^(DISCORD|TELEGRAM|SLACK|WHATSAPP|SIGNAL|MATRIX)_/.test(k)) delete dispatchEnv[k];
      }
      dispatchEnv.AGENT_RUN_MODE = gate.mode;
      // Read-only kinds (answer, document, plan) run Hermes read-only for
      // everyone; otherwise the teammate mode decides.
      const hermesMode = requestKinds.isReadOnlyKind(kind) ? 'readonly' : gate.hermesMode;
      if (hermesMode) {
        // Teammates' and read-only Hermes runs are always boxed, whatever .env says.
        dispatchEnv.AGENT_HERMES_SANDBOX = 'on';
        dispatchEnv.AGENT_HERMES_MODE = hermesMode;
      } else {
        delete dispatchEnv.AGENT_HERMES_MODE;
      }
      if (kind) dispatchEnv.AGENT_KIND = kind;
      else delete dispatchEnv.AGENT_KIND;
      if (helper) dispatchEnv.AGENT_HELPER = helper;
      else delete dispatchEnv.AGENT_HELPER;
      // Approval level -> claude's flags. Levels that ask get a run token for
      // the approval helper; a review never asks (approval-levels.js).
      const runLevel = level || (readOnly ? 'review' : 'auto');
      const tools = approvalLevels.toolsFor(runLevel, {
        scriptsDir: path.resolve(DASHBOARD_DIR, 'orchestration').replace(/\\/g, '/'),
      });
      Object.assign(dispatchEnv, {
        AGENT_LEVEL: runLevel,
        CLAUDE_PERMISSION_MODE: tools.permissionMode,
        CLAUDE_ALLOWED_TOOLS: tools.allowed,
        CLAUDE_DENIED_TOOLS: tools.denied,
      });
      delete dispatchEnv.APPROVAL_TOKEN;
      if (tools.asks && (agent === 'claude' || agent === 'auto')) {
        dispatchEnv.APPROVAL_TOKEN = approvals.registerRun({
          runId: effectiveRunId,
          repo,
          level: runLevel,
        });
        dispatchEnv.APPROVAL_URL = `http://127.0.0.1:${PORT}`;
      }
      if (reviewBase) dispatchEnv.AGENT_REVIEW_BASE = reviewBase;
      else delete dispatchEnv.AGENT_REVIEW_BASE;

      if (isWin) {
        dispatchEnv.APPDATA = path.join(OPENCLAW_HOME, 'AppData', 'Roaming');
        dispatchEnv.LOCALAPPDATA = path.join(OPENCLAW_HOME, 'AppData', 'Local');
      }

      // The script records a run only once it gets as far as runs.jsonl. What
      // it prints before that (missing CLI, bad repo, git refusing a worktree)
      // goes here, so an early exit is not silent.
      const dispatchLogFd = fs.openSync(path.join(DASHBOARD_DIR, 'logs', 'dispatch.log'), 'a');
      fs.writeSync(
        dispatchLogFd,
        `\n[${new Date().toISOString()}] ${effectiveRunId} ${agent} ${repo} ${safeBranch}\n`
      );
      const child = require('child_process').spawn(
        bashBin,
        [scriptPath, agent, repoPath, safeBranch, promptFile, effectiveRunId],
        {
          cwd: DASHBOARD_DIR,
          windowsHide: true,
          detached: true,
          stdio: ['ignore', dispatchLogFd, dispatchLogFd],
          env: dispatchEnv,
        }
      );
      fs.closeSync(dispatchLogFd);
      child.unref();
      child.on('error', (err) => console.error('dispatch spawn failed:', err.message));

      return { runId: effectiveRunId, agent, repo, branch: safeBranch };
    }
  );
}

function detectActionableTask(message, agentKey) {
  if (!message || typeof message !== 'string') return { actionable: false };
  const text = message.trim();
  if (text.length < 3) return { actionable: false };

  // Explicit directive prefix patterns
  const directivePrefixRegex =
    /^(?:task|todo|do|assign|directive|instruction|command|run|dispatch):\s*(.+)$/i;
  const prefixMatch = text.match(directivePrefixRegex);
  const taskContent = prefixMatch ? prefixMatch[1].trim() : text;

  // Conversational / greeting patterns that should NOT trigger dispatch on their own
  const conversationalRegex =
    /^(hi|hello|hey|greetings|good\s+(morning|afternoon|evening)|who\s+are\s+you\??|what\s+can\s+you\s+do\??|what\s+is\s+your\s+role\??|are\s+you\s+(there|up|ready)\??|status\??|help\??|test)$/i;
  if (!prefixMatch && taskContent.length < 35 && conversationalRegex.test(taskContent)) {
    return { actionable: false };
  }

  // Action verbs / imperative keywords indicating real work
  const actionVerbRegex =
    /\b(build|fix|implement|create|add|update|refactor|audit|test|scan|write|deploy|generate|delete|remove|patch|repair|clean|setup|configure|verify|inspect|run|investigate|execute|dispatch|benchmark|monitor|migrate|resolve|develop|scaffold|optimize|automate)\b/i;

  if (prefixMatch || actionVerbRegex.test(taskContent)) {
    // Determine target subagent
    let targetAgent = 'auto'; // default: local hermes first with claude fallback
    const lower = taskContent.toLowerCase();

    const isSecurityAudit =
      agentKey === 'sec' ||
      /\b(security\s+(audit|scan|review|assessment|probe|check|test)|vulnerability|mantis|rebac|cve|penetration|pentest|exploit|threat\s+model|access\s+control\s+audit)\b/i.test(
        taskContent
      );
    const isQA =
      agentKey === 'qa' ||
      /\b(unit\s+test|e2e|integration\s+test|lint|pre-commit|test\s+suite|coverage|vitest|jest)\b/i.test(
        taskContent
      );
    const isAdvisory =
      /\b(plan|strategy|enroll|enrolling|marketing|campaign|pitch|outreach|proposal|deck|copy|advisory|gtm|funnel|pricing|sow)\b/i.test(
        taskContent
      ) &&
      !/\b(code|script|api|endpoint|unit\s+test|refactor|function|database|schema|docker|bug|fix|pr|commit|repo)\b/i.test(
        taskContent
      );

    if (isAdvisory) {
      targetAgent = 'advisory';
    } else if (isSecurityAudit) {
      targetAgent = 'mantis';
    } else if (isQA) {
      targetAgent = 'auto';
    } else if (
      agentKey === 'hermes' ||
      lower.includes('@hermes') ||
      lower.includes('hermes runner')
    ) {
      targetAgent = 'hermes';
    } else if (
      agentKey === 'openhands' ||
      lower.includes('canvas') ||
      lower.includes('openhands')
    ) {
      targetAgent = 'openhands';
    } else if (lower.includes('@claude')) {
      targetAgent = 'claude';
    } else if (lower.includes('@codex')) {
      targetAgent = 'codex';
    } else if (lower.includes('@mantis')) {
      targetAgent = 'mantis';
    }

    return {
      actionable: true,
      task: taskContent,
      targetAgent,
      isAdvisory,
    };
  }

  return { actionable: false };
}

function handleRequest(req, res) {
  // OpenHands (Agent Canvas) is not proxied: its UI serves from "/" with
  // absolute /assets and /api paths, so it cannot live under /canvas/. It runs
  // on 127.0.0.1:3000 (docker/openhands.compose.yml) and the Canvas tab embeds
  // it directly when the dashboard is opened on this Mac.

  // ── Auth & Team Management Endpoints ──
  if (req.url.startsWith('/login')) {
    const user = auth.getSessionUser(req);
    if (user && req.method === 'GET') {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
    req.url = '/login.html';
    return serveStaticFile(req, res);
  }

  if (req.url.startsWith('/logout')) {
    res.writeHead(302, {
      'Set-Cookie': auth.clearSessionCookie(),
      Location: '/login',
    });
    return res.end();
  }

  if (req.url.startsWith('/api/auth/login') && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      try {
        const { username, password } = JSON.parse(body || '{}');
        if (!auth.verifyCredentials(username, password)) {
          return sendJson(res, 401, { ok: false, error: 'Invalid username or password' });
        }

        const cookie = auth.createSessionCookie(username);
        res.writeHead(200, {
          'Set-Cookie': cookie,
          'Content-Type': 'application/json',
        });
        res.end(
          JSON.stringify({
            ok: true,
            user: username,
            message: 'Logged in successfully.',
          })
        );
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
    });
    return;
  }

  if (req.url.startsWith('/api/auth/logout')) {
    res.writeHead(200, {
      'Set-Cookie': auth.clearSessionCookie(),
      'Content-Type': 'application/json',
    });
    return res.end(JSON.stringify({ ok: true, message: 'Logged out successfully' }));
  }

  if (req.url.startsWith('/api/auth/me') || req.url.startsWith('/api/auth/status')) {
    const user = auth.getSessionUser(req);
    return sendJson(res, 200, {
      authenticated: !!user,
      user: user || null,
    });
  }

  if (req.url.startsWith('/api/telemetry')) {
    let telemetry = {};
    if (fs.existsSync(TELEMETRY_FILE)) {
      try {
        telemetry = JSON.parse(fs.readFileSync(TELEMETRY_FILE, 'utf8'));
      } catch (_) {}
    }
    if (!telemetry.host) {
      telemetry.host = getHostSpecs();
    }
    return sendJson(res, 200, telemetry);
  }
  if (req.url.startsWith('/api/digest')) {
    return handleDigest(req, res);
  }
  if (req.url.startsWith('/api/costs')) {
    return handleCosts(req, res);
  }
  if (req.url.startsWith('/api/invoicing/summary')) {
    const url = new URL(req.url, 'http://localhost');
    const clientKey = url.searchParams.get('client') || 'telangana-live';
    const summary = getInvoicingSummary({
      baseDir: DASHBOARD_DIR,
      tasksFile: resolveTasksFile(DASHBOARD_DIR),
      runsFile: RUNS_FILE,
      callsFile: AI_CALLS_FILE,
      clientKey,
    });
    return sendJson(res, 200, summary);
  }
  if (req.url.startsWith('/api/invoicing/templates') && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, templates: SOW_TEMPLATES });
  }
  if (req.url.startsWith('/api/invoicing/sow') && req.method === 'POST') {
    readJsonBody(req, 16 * 1024)
      .then((b) => {
        const sow = generateMilestoneSOW(b);
        return sendJson(res, 200, { ok: true, sow });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    return;
  }
  if (req.url.startsWith('/api/invoicing/margin') && req.method === 'POST') {
    readJsonBody(req, 16 * 1024)
      .then((b) => {
        const margin = estimateOnboardingMargin(b);
        return sendJson(res, 200, { ok: true, margin });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    return;
  }
  if (req.url.startsWith('/api/config')) {
    return sendJson(res, 200, {
      operatorName: OPERATOR_NAME,
      personaModel: PERSONA_MODEL,
      host: getHostSpecs(),
    });
  }
  if (req.url.startsWith('/api/history')) {
    return serveJsonFile(res, HISTORY_FILE, []);
  }
  if (req.url.split('?')[0] === '/api/context/overview' && req.method === 'GET') {
    // Context page: team members + memory (mine / shared / combined).
    const local =
      PORT == 8788 || process.env.STRICT_TENANT_ISOLATION === 'true'
        ? (memory.episodicMemory || []).filter(
            (m) => m.tenantId === 'tenant:drisyon_core' || !m.tenantId
          )
        : memory.episodicMemory || [];
    const team = teamStore
      ? teamStore
          .teamContext()
          .then((t) => ({ team: t }))
          .catch((err) => ({ error: String(err.message || 'unreachable').slice(0, 120) }))
      : Promise.resolve({});
    team
      .then(({ team: t = null, error = null }) =>
        sendJson(res, 200, buildContextView({ local, team: t, error }))
      )
      .catch(() => sendJson(res, 500, { ok: false, error: 'could not build the context view' }));
    return;
  }
  // /api/agents/repo/preview and /repo/file (the Ops console's Preview tab)
  // were removed 2026-11-23: they read files from any folder for any
  // signed-in person (`repo` was not validated).
  if (req.url === '/api/agents/run/push-pr' && req.method === 'POST') {
    if (!isSameSiteJson(req)) {
      return sendJson(res, 403, { ok: false, error: 'cross-site request refused' });
    }
    // Pushing publishes a branch to GitHub: admins only (the Ask page's
    // "Send for review" and the Ops console's Push & PR).
    if (!isAdmin(req)) {
      return sendJson(res, 403, { ok: false, error: 'only an admin can send a draft for review' });
    }
    readJsonBody(req, 16 * 1024)
      .then((b) => {
        const runId = String(b.runId || '').trim();
        if (!runId) return sendJson(res, 400, { ok: false, error: 'runId is required' });

        const { runs = [] } = readRuns(RUNS_FILE, 1000);
        const run = runs.find((r) => r.id === runId);
        if (!run) return sendJson(res, 404, { ok: false, error: `run '${runId}' not found` });
        if (!run.branch)
          return sendJson(res, 400, { ok: false, error: 'this run has no git branch recorded' });

        const pushDir =
          run.worktree && fs.existsSync(run.worktree) ? run.worktree : resolveRepoPath(run.repo);
        if (!pushDir || !fs.existsSync(pushDir)) {
          return sendJson(res, 404, {
            ok: false,
            error: 'target workspace directory is not available on disk',
          });
        }

        let remote =
          readOrigin(pushDir) || (run.repo ? readOrigin(resolveRepoPath(run.repo)) : null);
        if (!remote) {
          try {
            remote = require('child_process')
              .execFileSync('git', ['remote', 'get-url', 'origin'], {
                cwd: pushDir,
                encoding: 'utf8',
                timeout: 5000,
              })
              .trim();
          } catch (_) {}
        }
        if (!remote) {
          return sendJson(res, 400, {
            ok: false,
            error: 'no git remote origin found. Configure a remote URL before pushing.',
          });
        }

        const prUrl = prUrlOf(remote, run.branch);

        // Never push a secret the agent committed (secret-scan.js). Findings
        // name file, line and rule only; the value is never sent back.
        let leaks;
        try {
          const gitOut = (args, cwd) =>
            require('child_process').execFileSync('git', args, {
              cwd,
              encoding: 'utf8',
              timeout: 30000,
              maxBuffer: 64 * 1024 * 1024,
              stdio: ['ignore', 'pipe', 'pipe'],
            });
          leaks = secretScan.scanRange({
            git: gitOut,
            cwd: pushDir,
            base: 'origin/HEAD',
            head: run.branch,
          });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: 'could not check the branch for secrets, so it was not pushed',
          });
        }
        if (leaks.length) {
          return sendJson(res, 409, {
            ok: false,
            error: `Not pushed: the agent's commits look like they contain secrets (${leaks.length}). Rotate anything real and remove it from the branch first.`,
            findings: leaks.slice(0, 20),
          });
        }

        execFile(
          'git',
          ['push', '-u', 'origin', run.branch],
          {
            cwd: pushDir,
            timeout: 30000,
            env: {
              ...process.env,
              GIT_TERMINAL_PROMPT: '0',
              GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
              GIT_LFS_SKIP_SMUDGE: '1',
            },
          },
          (err, stdout, stderr) => {
            if (err) {
              const errStr = `${err.message || ''} ${stderr || ''}`;
              let userMsg = 'Git push failed';
              if (/permission denied|publickey|access denied/i.test(errStr)) {
                userMsg = 'Git push denied: SSH key or push permission required for remote origin.';
              } else if (/timed? out/i.test(errStr)) {
                userMsg = 'Git push timed out (30s).';
              } else if (stderr) {
                userMsg = `Git push failed: ${stderr.trim()}`;
              }
              return sendJson(res, 500, {
                ok: false,
                error: userMsg,
                details: errStr.slice(0, 300),
              });
            }

            // Open the PR itself (pr-open.js, gh on this Mac); without gh or
            // access the person gets the compare page as before.
            const { rootOf } = require('./agent-queue');
            const rootRun = runs.find((r) => r.id === rootOf(runs, run.id)) || run;
            const result = require('./followup').resultOf(run);
            const prOpen = require('./pr-open');
            prOpen
              .openPr({
                cwd: pushDir,
                branch: run.branch,
                title: prOpen.prTitle(rootRun.task),
                body: prOpen.prBody({ request: rootRun.task, summary: result && result.result, branch: run.branch }),
              })
              .catch((err) => ({ error: err.message }))
              .then((pr) =>
                sendJson(res, 200, {
                  ok: true,
                  runId: run.id,
                  branch: run.branch,
                  remote,
                  prUrl: pr.url || prUrl,
                  prOpened: Boolean(pr.url),
                  prExisting: Boolean(pr.existing),
                  prNote: pr.url ? null : `Pushed, but the pull request was not opened automatically (${pr.error}). Finish it on GitHub.`,
                  stdout: String(stdout || '').trim(),
                })
              );
            return undefined;
          }
        );
      })
      .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
    return;
  }
  if (req.url === '/api/agents/run/reflect' && req.method === 'POST') {
    if (!isSameSiteJson(req)) {
      return sendJson(res, 403, { ok: false, error: 'cross-site request refused' });
    }
    readJsonBody(req, 16 * 1024)
      .then((b) => {
        const runId = String(b.runId || '').trim();
        if (!runId) return sendJson(res, 400, { ok: false, error: 'runId is required' });

        const { runs = [] } = readRuns(RUNS_FILE, 1000);
        const run = runs.find((r) => r.id === runId);
        if (!run) return sendJson(res, 404, { ok: false, error: `run '${runId}' not found` });

        const result = recordRunReflection({ run, memory });
        return sendJson(res, 200, result);
      })
      .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
    return;
  }
  if (req.url.startsWith('/api/agents/run/audit') && req.method === 'GET') {
    const parsedUrl = new URL(req.url, 'http://localhost');
    const runId = parsedUrl.searchParams.get('id') || '';
    if (!runId) return sendJson(res, 400, { ok: false, error: 'id parameter is required' });

    const { runs = [] } = readRuns(RUNS_FILE, 1000);
    const run = runs.find((r) => r.id === runId);
    if (!run) return sendJson(res, 404, { ok: false, error: `run '${runId}' not found` });

    let diffText = '';
    const worktreeDir = run.worktree && fs.existsSync(run.worktree) ? run.worktree : null;
    if (worktreeDir) {
      try {
        diffText = require('child_process').execFileSync('git', ['diff', 'HEAD~1...HEAD'], {
          cwd: worktreeDir,
          encoding: 'utf8',
          timeout: 5000,
        });
      } catch (_) {
        try {
          diffText = require('child_process').execFileSync('git', ['diff', 'origin/main...HEAD'], {
            cwd: worktreeDir,
            encoding: 'utf8',
            timeout: 5000,
          });
        } catch (_) {}
      }
    }

    if (!diffText && run.log && fs.existsSync(run.log)) {
      try {
        const log = fs.readFileSync(run.log, 'utf8');
        const diffMatches = log.match(
          /diff --git[\s\S]*?(?=(?:diff --git|== claude finished|\n\n\n|$))/g
        );
        if (diffMatches) diffText = diffMatches.join('\n');
      } catch (_) {}
    }

    const auditResult = auditDiff(diffText);
    return sendJson(res, 200, { ok: true, runId: run.id, ...auditResult });
  }
  if (req.url === '/api/agents/route' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((b) => {
        const task = String(b.task || '').trim();
        let worktree = '';
        if (b.repo) {
          worktree = resolveRepoPath(b.repo) || '';
        }
        const result = classifyTaskDifficulty(task, {
          files: b.files,
          worktree,
          context: b.context,
        });
        return sendJson(res, 200, { ok: true, ...result });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: `bad request: ${err.message}` }));
    return;
  }
  if (req.url.split('?')[0].startsWith('/api/dev/') && req.method === 'POST') {
    const devRoute = req.url.split('?')[0];
    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'chat:interact', 'resource:ollama_cluster');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: chat:interact required',
        path: authVerdict.path,
      });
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
            ? require('./lib/langchain/repo-grounding').listRepoFiles(repoPath, { maxFiles: 500 })
            : [];
          const memories = repo ? await dispatchMemories(repo, prompt).catch(() => []) : [];
          const result = await require('./lib/langchain/task-spec').generateTaskSpec({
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
          const result = await require('./lib/langchain/spec-splitter').splitSpecIntoSubtasks({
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
          const result = await require('./lib/langchain/pr-review').reviewDiff({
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
          const result = await require('./lib/langchain/log-analyzer').analyzeRunLog({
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
          const result = await require('./lib/langchain/antidote-chain').synthesizeAntidote({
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
          const result = await require('./lib/langchain/ops-digest').generateOpsDigest({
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
          const grounding = require('./lib/langchain/repo-grounding');
          const result = await require('./lib/langchain/ops-agent').askOpsAgent({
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
          const { useLangGraph } = require('./lib/langchain/models');
          if (!useLangGraph()) {
            return sendJson(res, 200, {
              ok: true,
              source: 'fallback',
              fallbackReason: 'USE_LANGGRAPH is not enabled',
              status: 'disabled',
            });
          }
          const { createDevLoopGraph, DEFAULT_MIN_EVAL_SCORE } = require('./lib/langgraph/dev-loop-graph');
          const { createSqliteCheckpointer } = require('./lib/langgraph/sqlite-checkpointer');
          const { Command } = require('@langchain/langgraph');
          const { evaluateRun } = require('./orchestration/eval-gate');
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
                ? require('./lib/langchain/repo-grounding').listRepoFiles(repoPath, { maxFiles: 500 })
                : [];
              const resSpec = await require('./lib/langchain/task-spec').generateTaskSpec({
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
              return { ...ev, passed: ev.eval_score >= minEvalScore && ev.gate_verdict !== 'REJECTED' };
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
                maxRetries: Number.isFinite(Number(b.maxRetries)) ? Math.max(1, Math.min(3, Number(b.maxRetries))) : 2,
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
    return;
  }
  if (req.url === '/api/agents/precompact/save' && req.method === 'POST') {
    const refused = promptWriteRefusal({ admin: isAdmin(req), headers: req.headers });
    if (refused) return sendJson(res, refused.status, { ok: false, error: refused.error });
    readJsonBody(req, 128 * 1024)
      .then((b) => {
        const runId = String(b.runId || '').trim();
        if (!runId) return sendJson(res, 400, { ok: false, error: 'runId is required' });
        const saved = precompactPreserver.savePrecompactCheckpoint(
          runId,
          b.state || b.transcript || b.steps || b,
          {
            ledgerDB,
            memoryEngine: memory,
            tokenUsage: b.tokenUsage,
          }
        );
        return sendJson(res, 200, { ok: true, checkpoint: saved });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: `bad request: ${err.message}` }));
    return;
  }
  if (req.url.startsWith('/api/agents/precompact') && req.method === 'GET') {
    const parsedUrl = new URL(req.url, 'http://localhost');
    const runId = parsedUrl.searchParams.get('runId') || '';
    if (!runId) return sendJson(res, 400, { ok: false, error: 'runId query parameter required' });
    const checkpoint = precompactPreserver.getPrecompactCheckpoint(runId, { ledgerDB });
    if (!checkpoint)
      return sendJson(res, 404, { ok: false, error: `no checkpoint found for run ${runId}` });
    return sendJson(res, 200, { ok: true, checkpoint });
  }
  if (req.url === '/api/antidotes/synthesize' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((b) => {
        const entry = incidentToAntidote.synthesizeAntidote(b);
        if (b.autoRegister !== false) {
          incidentToAntidote.registerAntidote(entry, {
            memoryEngine: memory,
            ledgerDB,
            blackboard,
          });
        }
        return sendJson(res, 200, { ok: true, antidote: entry });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: `bad request: ${err.message}` }));
    return;
  }
  if (req.url === '/api/antidotes/mine' && req.method === 'POST') {
    readJsonBody(req, 32 * 1024)
      .then((b) => {
        const source = b.source || 'git';
        const limit = Number(b.limit) || 15;
        let candidates = [];
        if (source === 'runs') {
          const { runs = [] } = readRuns(RUNS_FILE, 200);
          candidates = incidentToAntidote.mineFailedRuns(runs, { limit });
        } else {
          candidates = incidentToAntidote.mineGitCommits(DASHBOARD_DIR, { limit });
        }
        let addedCount = 0;
        if (b.autoRegister === true) {
          const resBatch = incidentToAntidote.batchRegister(candidates, {
            memoryEngine: memory,
            ledgerDB,
            blackboard,
          });
          addedCount = resBatch.added;
        }
        return sendJson(res, 200, {
          ok: true,
          source,
          minedCount: candidates.length,
          added: addedCount,
          candidates,
        });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: `bad request: ${err.message}` }));
    return;
  }
  if (req.url.startsWith('/api/antidotes') && req.method === 'GET') {
    const scope = new URL(req.url, 'http://localhost').searchParams.get('scope') || null;
    const antidotes = memory.getAntidotes({ scope });
    return sendJson(res, 200, { ok: true, count: antidotes.length, antidotes });
  }
  if (req.url === '/api/eval/challenges' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, challenges: evalHarness.getStandardChallenges() });
  }
  if (req.url === '/api/eval/record' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((b) => {
        const record = evalHarness.recordBenchmarkResult(b, {
          ledgerDB,
          blackboard,
        });
        return sendJson(res, 200, { ok: true, benchmark: record });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: `bad request: ${err.message}` }));
    return;
  }
  if (req.url.startsWith('/api/eval/leaderboard') && req.method === 'GET') {
    const board = evalHarness.getLeaderboard({ ledgerDB });
    return sendJson(res, 200, { ok: true, ...board });
  }
  if (req.url.startsWith('/api/eval/lab/')) {
    if (evalsLabApi.handle(req, res, { sendJson, readJsonBody })) return;
  }
  if (req.url.startsWith('/api/insights/')) {
    if (req.url === '/api/insights/inbox' && req.method === 'GET') {
      const runs = readRuns(RUNS_FILE, 500).runs || [];
      const cap = checkDispatchCap({
        agent: 'claude',
        runs,
        pending: pendingPaidRuns,
        cap: dispatchSettings.cap(),
      });
      const repos = repoRegistry.list().map((r) => ({ name: r.name, path: r.path, exists: r.exists }));
      return sendJson(
        res,
        200,
        opsInsights.buildActionInbox({
          runs,
          memories: memory.episodicMemory || [],
          repos,
          cap,
          existingAntidotes: memory.antidotes || [],
        })
      );
    }
    if (!isSameSiteJson(req)) {
      return sendJson(res, 403, { ok: false, error: 'cross-site request refused' });
    }
    if (!isAdmin(req)) {
      return sendJson(res, 403, { ok: false, error: 'admin only' });
    }
    if (req.url === '/api/insights/approve-antidote' && req.method === 'POST') {
      return readJsonBody(req, 16 * 1024)
        .then((b) => {
          const pattern = String((b && b.pattern) || '').trim().slice(0, 200);
          const antidote = String((b && b.antidote) || '').trim().slice(0, 600);
          const repo = String((b && b.repo) || 'general').trim().slice(0, 80);
          const runId = String((b && b.runId) || '').trim().slice(0, 100);
          if (!pattern || !antidote) return sendJson(res, 400, { ok: false, error: 'pattern and antidote are required' });
          const entry = {
            id: `ANT-${Date.now().toString(36).toUpperCase()}`,
            runId: runId || null,
            pattern,
            symptom: String((b && b.symptom) || pattern).slice(0, 200),
            antidote,
            scope: Array.isArray(b && b.scope) ? b.scope.slice(0, 6).map(String) : [repo],
            createdAt: new Date().toISOString(),
          };
          memory.antidotes.push(entry);
          memory.storeMemory({
            title: `Antidote: ${pattern}`,
            content: `${entry.symptom}\n\nAntidote: ${antidote}`,
            category: 'antidote',
            projectId: repo,
            tenantId: IS_DRISYON_PORTAL ? 'tenant:drisyon_core' : 'tenant:default',
            tags: ['antidote', 'approved', repo],
          });
          return sendJson(res, 201, { ok: true, antidote: entry });
        })
        .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
    }
    if (req.url === '/api/insights/dedupe-apply' && req.method === 'POST') {
      const before = memory.episodicMemory || [];
      const resDedupe = opsInsights.computeDuplicateGroups(before);
      if (!resDedupe.removedCount) {
        return sendJson(res, 200, { ok: true, removedCount: 0, remaining: before.length });
      }
      let backup = null;
      try {
        backup = `${memory.storagePath}.bak-${Date.now()}`;
        fs.copyFileSync(memory.storagePath, backup);
      } catch (_) {
        backup = null;
      }
      memory.episodicMemory = resDedupe.kept;
      memory.saveToDisk();
      return sendJson(res, 200, {
        ok: true,
        removedCount: resDedupe.removedCount,
        remaining: resDedupe.kept.length,
        groups: resDedupe.groups,
        backup: backup ? path.basename(backup) : null,
      });
    }
    if (req.url === '/api/insights/index-repo' && req.method === 'POST') {
      return readJsonBody(req, 4096)
        .then((b) => {
          const repoName = String((b && b.repo) || '').trim();
          if (!/^[a-zA-Z0-9._-]+$/.test(repoName)) {
            return sendJson(res, 400, { ok: false, error: 'invalid repo name' });
          }
          const repoPath = IS_DRISYON_PORTAL ? repoRegistry.resolve(repoName) : resolveRepoPath(repoName);
          const draft = opsInsights.draftRepoIndex({ repoName, repoPath });
          if (!draft) return sendJson(res, 404, { ok: false, error: `repo path not found: ${repoName}` });
          const stored = memory.storeMemory({
            ...draft,
            tenantId: IS_DRISYON_PORTAL ? 'tenant:drisyon_core' : 'tenant:default',
          });
          return sendJson(res, 201, { ok: true, memory: stored });
        })
        .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
    }
    return sendJson(res, 404, { ok: false, error: 'unknown insights endpoint' });
  }
  if (req.url.startsWith('/api/freefall')) {
    if (freefallBridge.handle(req, res, { sendJson, readJsonBody })) return;
  }
  if (req.url.startsWith('/api/agents/')) {
    if (approvalsApi.handle(req, res, { sendJson, readJsonBody })) return;
    if (agentsApi.handle(req, res, { sendJson, readJsonBody })) return;
    return sendJson(res, 404, { ok: false, error: 'not found' });
  }
  if (req.url.startsWith('/api/runs')) {
    // ?scope=team: every teammate's runs from Supabase; local file if that fails.
    if (teamStore && /[?&]scope=team(&|$)/.test(req.url)) {
      teamStore
        .teamRuns()
        .then((body) => sendJson(res, 200, body))
        .catch((err) =>
          sendJson(res, 200, {
            ...readRuns(RUNS_FILE),
            source: 'local',
            note: `team runs unavailable: ${err.message}`,
          })
        );
      return;
    }
    return sendJson(res, 200, readRuns(RUNS_FILE));
  }
  if (req.url.startsWith('/api/repos')) {
    return sendJson(res, 200, { ok: true, repos: listAvailableRepos() });
  }
  if (req.url.startsWith('/api/rebac/inspect')) {
    const actor =
      tenantActorOf(req);
    const authVerdict = rebac.canAccess(actor, 'ping:execute', 'resource:ollama_cluster');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, { ok: false, error: 'ReBAC authorization denied' });
    }
    return sendJson(res, 200, {
      nodes: Array.from(rebac.nodes.entries()),
      edges: rebac.edges,
    });
  }
  if (req.url.startsWith('/api/tasks')) {
    return handleTasks(req, res);
  }
  if (req.url.startsWith('/api/cohort/candidates')) {
    const parts = req.url.split('?')[0].split('/');
    const candidateId = parts[4];
    if (req.method === 'GET' && !candidateId) {
      return sendJson(res, 200, { ok: true, candidates: cohortCandidates.list() });
    }
    if (req.method === 'POST' && !candidateId) {
      return readJsonBody(req, MAX_TASK_BODY_BYTES)
        .then((input) => {
          const r = cohortCandidates.create(input || {});
          return r.ok ? sendJson(res, 201, r) : sendJson(res, 400, r);
        })
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    }
    if (req.method === 'PATCH' && candidateId) {
      return readJsonBody(req, MAX_TASK_BODY_BYTES)
        .then((input) => {
          const r = cohortCandidates.updateStage(candidateId, input && input.stage);
          return r.ok ? sendJson(res, 200, r) : sendJson(res, 400, r);
        })
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    }
    return sendJson(res, 405, { ok: false, error: 'use GET/POST /api/cohort/candidates or PATCH /api/cohort/candidates/<id>' });
  }
  if (req.url.startsWith('/api/agent/transcripts')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const agentFilter = parsedUrl.searchParams.get('agent');
    const limit = parseInt(parsedUrl.searchParams.get('limit') || '100', 10);
    const exportMode = parsedUrl.searchParams.get('export');

    if (req.method === 'DELETE') {
      const cleared = clearTranscripts({ agent: agentFilter });
      return sendJson(res, 200, { ok: cleared, clearedAgent: agentFilter || 'all' });
    }

    if (exportMode === 'md' || exportMode === 'markdown') {
      const mdContent = exportTranscriptsMarkdown({ agent: agentFilter });
      const filename = `transcript-${agentFilter || 'all-agents'}-${new Date().toISOString().slice(0, 10)}.md`;
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(mdContent);
    }

    const transcripts = getTranscripts({ agent: agentFilter, limit });
    return sendJson(res, 200, {
      ok: true,
      agent: agentFilter || 'all',
      count: transcripts.length,
      transcripts,
    });
  }
  if (req.url.startsWith('/api/agent/chat') && req.method === 'POST') {
    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'chat:interact', 'resource:ollama_cluster');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: chat:interact required',
        path: authVerdict.path,
      });
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const userMessage = payload.message || '';
        const agentKey = payload.agent || 'po';
        const agentTitles = {
          po: '🧭 Arunachala Ramana',
          bizdev: '💼 Vikram Patel',
          marketing: '📢 Priya Nair',
          tech: '💻 Tech Lead & Architect',
          qa: '🧪 QA & Verification Specialist',
          sec: '🛡️ AppSec Lead (Mantis)',
          cfo: '📊 Ananya Sundaram',
          infra: '🛠️ DevOps & Infrastructure',
          doc: '📝 Documentation Specialist',
          hermes: '🐍 Hermes Local Runner',
        };
        const agentSystemPrompts = {
          po: 'You are Arunachala Ramana, AI Product Strategist & Product Owner for tt-ai-stack. You are calm, strategic, practical, and precise. Help the user break down scope, plan architectures, orchestrate tech/qa/infra/doc subagents, and prioritize tasks.',
          bizdev:
            'You are the Revenue & Client Acquisition Lead for Drisyon AI. You evaluate client RFPs, draft Statements of Work (SOWs), price project milestones, and ensure deals are structured for high gross margins.',
          marketing:
            'You are the DevRel & Growth Marketing Specialist for Drisyon AI. You write technical case studies, distill engineering wins into public thought leadership, and drive inbound demand across Nostr, X, and LinkedIn.',
          tech: 'You are Tech Lead & Architect for tt-ai-stack. You specialize in code implementation, refactoring, and system architecture.',
          qa: 'You are QA & Verification Specialist for tt-ai-stack. You focus on automated testing, validation, and pre-commit checks.',
          sec: 'You are the AppSec Specialist & Security Auditor (Google Mantis). You audit API routes, reproduce vulnerabilities, and verify ReBAC tenant isolation.',
          cfo: 'You are the AI Unit Economics & Finance Controller. You audit token consumption, calculate gross margins per client, and ensure delivery remains 80-90% profitable through local-first compute.',
          infra:
            'You are DevOps & Infrastructure Specialist for tt-ai-stack. You manage Docker, Ollama configurations, and runtime health.',
          doc: 'You are Documentation Specialist for tt-ai-stack. You maintain memory logs, changelogs, and project state.',
        };

        const targetRepo = payload.repo || path.basename(DASHBOARD_DIR);
        const targetRepoPath = resolveRepoPath(targetRepo);

        // Conversational /remember shortcut: /remember [global|repo] <rule> or "remember: ..."
        const rememberPrefixRegex =
          /^(?:\/remember|remember|\/memory):?\s*(?:(all|global|company|team|repo|local):\s*)?(.+)$/is;
        const rememberMatch = userMessage.trim().match(rememberPrefixRegex);
        if (rememberMatch) {
          const scopeModifier = (rememberMatch[1] || '').toLowerCase();
          const memoryContent = rememberMatch[2].trim();
          const isGlobal =
            scopeModifier === 'all' ||
            scopeModifier === 'global' ||
            scopeModifier === 'company' ||
            scopeModifier === 'team' ||
            /\b(for all (projects|repos)|across all|company-wide|organization-wide)\b/i.test(
              memoryContent
            );

          let stored = null;
          try {
            stored = memory.storeMemory({
              title: `Rule: ${memoryContent.slice(0, 50)}`,
              content: memoryContent,
              category: 'guidelines',
              tenantId: isGlobal
                ? 'global'
                : actor.includes('drisyon')
                  ? 'tenant:drisyon_core'
                  : 'tenant:default',
              projectId: isGlobal ? 'global' : targetRepo,
              tags: isGlobal
                ? ['hub', 'topology:hub', 'chat_remember', 'global']
                : ['spoke', 'chat_remember', targetRepo],
            });
          } catch (memErr) {
            console.error('Failed to store chat memory:', memErr.message);
          }

          const reply = isGlobal
            ? `🌐 **Stored in Company-Wide Global Brain**\n\n> "${memoryContent}"\n\nAll autonomous agents across all repositories and portals will now recall this rule during planning and execution.`
            : `📁 **Stored in Project Memory (\`${targetRepo}\`)**\n\n> "${memoryContent}"\n\nAgents working on \`${targetRepo}\` will recall this rule.\n\n*(💡 **Tip**: To share across all projects, use \`/remember global: <rule>\`)*`;

          recordTranscript({
            agent: agentKey,
            agentTitle: agentTitles[agentKey] || agentKey,
            user: actor.replace('user:', ''),
            message: userMessage,
            reply,
            isAdvisory: false,
            spawned: null,
          });

          sendJson(res, 200, {
            ok: true,
            reply,
            agent: agentKey,
            memoryStored: stored ? { id: stored.id, scope: isGlobal ? 'hub' : 'spoke' } : null,
          });
          return;
        }

        // Detect if the directive is actionable
        const taskInfo =
          payload.dispatch === true
            ? { actionable: true, task: userMessage, targetAgent: payload.targetAgent || 'auto' }
            : detectActionableTask(userMessage, agentKey);

        let dispatchPromise = Promise.resolve(null);
        let dispatchWarning = null;

        if (taskInfo.actionable) {
          if (taskInfo.isAdvisory) {
            // Advisory / GTM initiative: persist in memory and tasks board without spawning code runners
            try {
              memory.storeMemory({
                title: `Advisory Directive: [${agentKey.toUpperCase()}] ${taskInfo.task.slice(0, 50)}`,
                content: `Strategist (${agentKey}) logged advisory initiative: "${taskInfo.task}".`,
                category: 'advisory_plan',
                tenantId: actor.includes('drisyon') ? 'tenant:drisyon_core' : 'tenant:default',
                projectId: targetRepo,
              });
            } catch (_) {}

            try {
              const tasksFile = resolveTasksFile(DASHBOARD_DIR);
              const taskObj = {
                title: taskInfo.task,
                project: targetRepo,
                owner: agentKey,
                status: 'intake',
                decision: 'copilot',
              };
              if (teamStore) {
                teamStore.createTask(taskObj).catch(() => {});
              } else {
                addLocalTask(tasksFile, taskObj);
              }
            } catch (_) {}
          } else {
            let routeDecision;
            if (require('./lib/langchain/models').useLangGraph()) {
              routeDecision = await require('./lib/langgraph/routing-graph').resolveChatDispatchRoute({
                task: taskInfo.task,
                files: Array.isArray(payload.files) ? payload.files : [],
                confirmed: payload.confirmed === true || payload.force === true,
                explicitTargetAgent: payload.targetAgent || null,
                fallbackTargetAgent: taskInfo.targetAgent,
              });
              if (routeDecision.ok) taskInfo.targetAgent = routeDecision.route;
            } else {
              const safetyCheck = validateDispatchSafety(taskInfo.task, payload);
              routeDecision = safetyCheck.ok
                ? { ok: true, route: taskInfo.targetAgent }
                : { ok: false, route: 'blocked', error: safetyCheck.error };
            }
            if (!routeDecision.ok) {
              dispatchWarning = routeDecision.error;
            } else {
              const branch = `${agentKey}/${taskInfo.targetAgent}-${Date.now().toString(36)}`;
              // Create the Kanban card first so we can link its taskId directly on the run.
              const tasksFile = resolveTasksFile(DASHBOARD_DIR);
              const taskObj = {
                title: taskInfo.task,
                project: targetRepo,
                owner: taskInfo.targetAgent,
                status: 'in_execution',
                decision: 'autonomous',
              };
              const cardPromise = teamStore
                ? teamStore.createTask(taskObj).catch((err) => {
                    console.error('Failed to create Supabase task for chat dispatch:', err.message);
                    return null;
                  })
                : Promise.resolve().then(() => {
                    try {
                      return addLocalTask(tasksFile, taskObj);
                    } catch (err) {
                      console.error('Failed to create local task for chat dispatch:', err.message);
                      return null;
                    }
                  });
              dispatchPromise = cardPromise
                .then((createdTask) =>
                  spawnAgentDispatch({
                    agent: taskInfo.targetAgent,
                    repo: targetRepo,
                    repoPath: targetRepoPath,
                    branch,
                    task: taskInfo.task,
                    taskId: createdTask && createdTask.id ? String(createdTask.id) : null,
                    by: actorOf(req),
                  }).then((dispatchRes) => ({ dispatchRes, createdTask }))
                )
                .then(({ dispatchRes, createdTask }) => {
                  // Record in episodic memory
                  try {
                    memory.storeMemory({
                      title: `Task Dispatched: [${taskInfo.targetAgent.toUpperCase()}] ${taskInfo.task.slice(0, 50)}`,
                      content: `Strategist (${agentKey}) dispatched subagent ${taskInfo.targetAgent} on branch ${branch} for repository ${targetRepo}. Task: "${taskInfo.task}". Run ID: ${dispatchRes.runId}.`,
                      category: 'task_dispatch',
                      tenantId: actor.includes('drisyon')
                        ? 'tenant:drisyon_core'
                        : 'tenant:default',
                      projectId: targetRepo,
                    });
                  } catch (_) {}

                  if (teamStore && createdTask && createdTask.id && dispatchRes && dispatchRes.runId) {
                    teamStore.moveTask(createdTask.id, 'in_execution', dispatchRes.runId).catch((err) => {
                      console.error('Failed to attach run_id to Supabase task:', err.message);
                    });
                  }

                  return dispatchRes;
                })
                .catch((err) => {
                  console.error('Task dispatch spawn failed:', err.message);
                  return { error: err.message };
                });
            }
          }
        }

        let repoContext = `\n\n---\nActive Target Repository: ${targetRepo} (${targetRepoPath})`;
        try {
          if (targetRepoPath && fs.existsSync(targetRepoPath)) {
            const files = fs
              .readdirSync(targetRepoPath)
              .filter((f) => !f.startsWith('.') && f !== 'node_modules' && f !== '.git')
              .slice(0, 25);
            if (files.length > 0) {
              repoContext += `\nTop-level files & directories: ${files.join(', ')}`;
            }

            const readmePath = path.join(targetRepoPath, 'README.md');
            if (fs.existsSync(readmePath)) {
              const readmeContent = fs
                .readFileSync(readmePath, 'utf8')
                .slice(0, 1500)
                .replace(/\r?\n+/g, ' ');
              repoContext += `\nREADME excerpt: ${readmeContent}`;
            }

            const pkgPath = path.join(targetRepoPath, 'package.json');
            if (fs.existsSync(pkgPath)) {
              try {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
                if (pkg.description) repoContext += `\nPackage description: ${pkg.description}`;
                if (pkg.scripts)
                  repoContext += `\nScripts: ${Object.keys(pkg.scripts).slice(0, 8).join(', ')}`;
              } catch (_) {}
            } else {
              const reqTxt = path.join(targetRepoPath, 'requirements.txt');
              if (fs.existsSync(reqTxt)) {
                const reqs = fs
                  .readFileSync(reqTxt, 'utf8')
                  .split('\n')
                  .filter(Boolean)
                  .slice(0, 10)
                  .join(', ');
                repoContext += `\nPython requirements: ${reqs}`;
              }
            }
          }
        } catch (_) {}

        let contextBlock = '';
        try {
          const memories = await dispatchMemories(targetRepo, userMessage);
          if (memories && memories.length > 0) {
            contextBlock =
              '\n\n---\nTeam & Project Context (shared memory):\n' +
              memories
                .map(
                  (m) =>
                    `- [${m.category || 'context'}] ${m.title}: ${(m.content || '').replace(/\s+/g, ' ').slice(0, 300)}`
                )
                .join('\n');
          }
        } catch (_) {}

        const baseSystemPrompt = agentSystemPrompts[agentKey] || agentSystemPrompts.po;
        const systemPrompt = baseSystemPrompt + repoContext + contextBlock;

        const finishChatReply = async (replyText) => {
          let reply = replyText;
          const dispatchResult = await dispatchPromise;
          if (dispatchResult && dispatchResult.runId) {
            reply += `\n\n---\n🚀 **Autonomous Subagent Dispatched**\n- **Subagent:** \`${dispatchResult.agent}\`\n- **Run ID:** \`${dispatchResult.runId}\`\n- **Branch:** \`${dispatchResult.branch}\`\n- **Repository:** \`${dispatchResult.repo}\`\n- **Status:** Active in isolated git worktree. Live tracking in the **Agent Runs** tab.`;
          } else if (dispatchWarning) {
            reply += `\n\n---\n⚠️ **Dispatch Notice:** ${dispatchWarning}`;
          }

          recordTranscript({
            agent: agentKey,
            agentTitle: agentTitles[agentKey] || agentKey,
            user: actor.replace('user:', ''),
            message: userMessage,
            reply,
            isAdvisory: Boolean(taskInfo.isAdvisory),
            spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
          });

          sendJson(res, 200, {
            ok: true,
            reply,
            agent: agentKey,
            spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
          });
        };

        if (require('./lib/langchain/models').useLangChain()) {
          try {
            const reply = await require('./lib/langchain/persona-chat').runPersonaChat({
              host: OLLAMA_HOST,
              port: OLLAMA_PORT,
              model: PERSONA_MODEL,
              temperature: 0.3,
              numPredict: PERSONA_MAX_TOKENS,
              timeoutMs: 45000,
              systemPrompt,
              userMessage,
              record: (call) => recordAiCall(AI_CALLS_FILE, call),
            });
            await finishChatReply(reply);
          } catch (_) {
            const dispatchResult = await dispatchPromise.catch(() => null);
            let reply = `Hello ${OPERATOR_NAME}! I am Arunachala Ramana. Received: "${userMessage}".`;
            if (dispatchResult && dispatchResult.runId) {
              reply += `\n\nStrategic priority established: Task dispatched directly to subagent \`${dispatchResult.agent}\` in an isolated git worktree.\n\n---\n🚀 **Autonomous Subagent Dispatched**\n- **Subagent:** \`${dispatchResult.agent}\`\n- **Run ID:** \`${dispatchResult.runId}\`\n- **Branch:** \`${dispatchResult.branch}\`\n- **Repository:** \`${dispatchResult.repo}\`\n- **Status:** Active. Live tracking in the **Agent Runs** tab.`;
            } else {
              reply += ` Local Ollama service is currently busy or offline, but I am standing by to orchestrate the workforce.`;
            }
            recordTranscript({
              agent: agentKey,
              agentTitle: agentTitles[agentKey] || agentKey,
              user: actor.replace('user:', ''),
              message: userMessage,
              reply,
              isAdvisory: Boolean(taskInfo.isAdvisory),
              spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
            });
            sendJson(res, 200, {
              ok: true,
              reply,
              agent: agentKey,
              spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
            });
          }
          return;
        }

        const ollamaReqData = JSON.stringify({
          model: PERSONA_MODEL,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          stream: false,
          options: { temperature: 0.3, num_predict: PERSONA_MAX_TOKENS },
        });

        const ollamaReq = http.request(
          {
            host: OLLAMA_HOST,
            port: OLLAMA_PORT,
            path: '/api/chat',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(ollamaReqData),
            },
            timeout: 45000,
          },
          (ollamaRes) => {
            let resData = '';
            ollamaRes.on('data', (chunk) => {
              resData += chunk;
            });
            ollamaRes.on('end', async () => {
              try {
                const parsed = JSON.parse(resData);
                recordPersonaCall('persona', parsed);
                // Handle different model response formats
                let reply = 'No response from model.';
                if (parsed.message && parsed.message.content) {
                  reply = parsed.message.content;
                } else if (parsed.choices && parsed.choices[0] && parsed.choices[0].text) {
                  reply = parsed.choices[0].text;
                } else if (typeof parsed === 'string') {
                  reply = parsed;
                }

                const dispatchResult = await dispatchPromise;
                if (dispatchResult && dispatchResult.runId) {
                  reply += `\n\n---\n🚀 **Autonomous Subagent Dispatched**\n- **Subagent:** \`${dispatchResult.agent}\`\n- **Run ID:** \`${dispatchResult.runId}\`\n- **Branch:** \`${dispatchResult.branch}\`\n- **Repository:** \`${dispatchResult.repo}\`\n- **Status:** Active in isolated git worktree. Live tracking in the **Agent Runs** tab.`;
                } else if (dispatchWarning) {
                  reply += `\n\n---\n⚠️ **Dispatch Notice:** ${dispatchWarning}`;
                }

                recordTranscript({
                  agent: agentKey,
                  agentTitle: agentTitles[agentKey] || agentKey,
                  user: actor.replace('user:', ''),
                  message: userMessage,
                  reply,
                  isAdvisory: Boolean(taskInfo.isAdvisory),
                  spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
                });

                sendJson(res, 200, {
                  ok: true,
                  reply,
                  agent: agentKey,
                  spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
                });
              } catch (e) {
                recordPersonaCall('persona', null, false);
                const dispatchResult = await dispatchPromise.catch(() => null);
                let reply = `[Local model error]: ${resData.slice(0, 150)}`;
                if (dispatchResult && dispatchResult.runId) {
                  reply += `\n\n🚀 **Autonomous Subagent Dispatched:** Run ID \`${dispatchResult.runId}\` on branch \`${dispatchResult.branch}\`.`;
                }

                recordTranscript({
                  agent: agentKey,
                  agentTitle: agentTitles[agentKey] || agentKey,
                  user: actor.replace('user:', ''),
                  message: userMessage,
                  reply,
                  isAdvisory: Boolean(taskInfo.isAdvisory),
                  spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
                });

                sendJson(res, 200, {
                  ok: true,
                  reply,
                  agent: agentKey,
                  spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
                });
              }
            });
          }
        );

        ollamaReq.on('error', async (e) => {
          recordPersonaCall('persona', null, false);
          const dispatchResult = await dispatchPromise.catch(() => null);
          let reply = `Hello ${OPERATOR_NAME}! I am Arunachala Ramana. Received: "${userMessage}".`;
          if (dispatchResult && dispatchResult.runId) {
            reply += `\n\nStrategic priority established: Task dispatched directly to subagent \`${dispatchResult.agent}\` in an isolated git worktree.\n\n---\n🚀 **Autonomous Subagent Dispatched**\n- **Subagent:** \`${dispatchResult.agent}\`\n- **Run ID:** \`${dispatchResult.runId}\`\n- **Branch:** \`${dispatchResult.branch}\`\n- **Repository:** \`${dispatchResult.repo}\`\n- **Status:** Active. Live tracking in the **Agent Runs** tab.`;
          } else {
            reply += ` Local Ollama service is currently busy or offline, but I am standing by to orchestrate the workforce.`;
          }

          recordTranscript({
            agent: agentKey,
            agentTitle: agentTitles[agentKey] || agentKey,
            user: actor.replace('user:', ''),
            message: userMessage,
            reply,
            isAdvisory: Boolean(taskInfo.isAdvisory),
            spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
          });
          sendJson(res, 200, {
            ok: true,
            reply,
            agent: agentKey,
            spawned: dispatchResult && dispatchResult.runId ? dispatchResult : null,
          });
        });

        ollamaReq.write(ollamaReqData);
        ollamaReq.end();
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
    });
    return;
  }
  if (req.url.startsWith('/api/ping')) {
    return handlePing(req, res);
  }
  if (req.url.startsWith('/api/models')) {
    const apiReq = http.get(
      { host: OLLAMA_HOST, port: OLLAMA_PORT, path: '/api/tags', timeout: PING_TIMEOUT_MS },
      (apiRes) => {
        let body = '';
        apiRes.on('data', (chunk) => {
          body += chunk;
        });
        apiRes.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            sendJson(res, 200, { ok: true, models: parsed.models || [] });
          } catch (e) {
            sendJson(res, 200, { ok: false, error: 'Failed to parse models', models: [] });
          }
        });
      }
    );
    apiReq.on('error', (err) => {
      sendJson(res, 200, { ok: false, error: err.message, models: [] });
    });
    return;
  }
  if (req.url.startsWith('/api/openclaw')) {
    return sendJson(res, 200, openclawCache);
  }
  // ── Drisyon Brain & Multi-Tenant Memory API ──
  if (req.url.startsWith('/api/memory/clusters') && req.method === 'GET') {
    const parsedUrl = new URL(req.url, 'http://localhost:8787');
    const tenant = parsedUrl.searchParams.get('tenant') || null;
    const clusters = memory.getClusters(tenant);
    return sendJson(res, 200, { ok: true, count: clusters.length, clusters });
  }
  if (req.url.startsWith('/api/memory/cluster-search') && req.method === 'POST') {
    readJsonBody(req, 16 * 1024)
      .then((b) => {
        const query = String(b.query || '').trim();
        const tenantId = b.tenantId || 'tenant:drisyon_core';
        const topK = Number(b.topK) || 5;
        const resSearch = memory.clusterSearch(query, { tenantId, topK });
        return sendJson(res, 200, { ok: true, ...resSearch });
      })
      .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    return;
  }
  if (req.url.startsWith('/api/memory/invariants')) {
    return sendJson(res, 200, { ok: true, invariants: memory.proceduralInvariants });
  }
  if (req.url.startsWith('/api/memory/search')) {
    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'memory:read', 'resource:memory_engine');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: memory:read required',
        path: authVerdict.path,
      });
    }
    const parsedUrl = new URL(req.url, 'http://localhost:8787');
    const query = parsedUrl.searchParams.get('q') || '';
    const options = {
      tenantId: parsedUrl.searchParams.get('tenant') || 'tenant:drisyon_core',
      projectId: parsedUrl.searchParams.get('project') || null,
      category: parsedUrl.searchParams.get('category') || null,
      topK: Number(parsedUrl.searchParams.get('topK')) || 10,
    };
    const wantTeam = teamStore && parsedUrl.searchParams.get('scope') === 'team';
    // ?scope=team: every teammate's memory (local if the team store fails).
    const source = wantTeam
      ? teamStore
          .teamMemories()
          .then((entries) => ({ source: 'team', entries }))
          .catch((err) => ({
            source: 'local',
            entries: memory.episodicMemory,
            note: `team memory unavailable: ${err.message}`,
          }))
      : Promise.resolve({ source: 'local', entries: memory.episodicMemory });
    source
      .then(({ source: from, entries, note }) =>
        searchMemory(entries, query, options).then((out) =>
          sendJson(res, 200, {
            ok: true,
            source: from,
            ranker: out.ranker,
            count: out.results.length,
            memories: out.results,
            ...(note || out.note ? { note: [note, out.note].filter(Boolean).join('; ') } : {}),
          })
        )
      )
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }
  if (req.url.startsWith('/api/memory/store') && req.method === 'POST') {
    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'memory:store', 'resource:memory_engine');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: memory:store required',
        path: authVerdict.path,
      });
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        // Hub & Spoke topology scoping
        if (payload.scope === 'hub') {
          payload.projectId = 'global';
          payload.tenantId = 'global';
          payload.tags = Array.from(new Set([...(payload.tags || []), 'hub', 'topology:hub']));
          payload.metadata = { ...(payload.metadata || {}), scope: 'hub', topology: 'hub' };
        } else {
          payload.tags = Array.from(new Set([...(payload.tags || []), 'spoke', 'topology:spoke']));
          payload.metadata = { ...(payload.metadata || {}), scope: 'spoke', topology: 'spoke' };
        }
        const stored = memory.storeMemory(payload);
        sendJson(res, 200, { ok: true, memory: stored });
      } catch (e) {
        sendJson(res, 400, { ok: false, error: e.message });
      }
    });
    return;
  }
  if (req.url.startsWith('/api/memory/promote') && req.method === 'POST') {
    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'memory:store', 'resource:memory_engine');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: memory:store required',
        path: authVerdict.path,
      });
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const memoryId = payload.id;
        const entry = memory.episodicMemory.find((m) => m.id === memoryId);
        if (!entry) {
          return sendJson(res, 404, { ok: false, error: 'Memory entry not found' });
        }
        // Promote spoke memory to global main hub
        const cleanTitle = (entry.title || 'Knowledge').replace(/^\[Hub\]\s*/i, '');
        const promoted = memory.storeMemory({
          tenantId: 'global',
          projectId: 'global',
          category: entry.category || 'context',
          title: `[Hub] ${cleanTitle}`,
          content: entry.content,
          tags: Array.from(
            new Set([
              ...(entry.tags || []).filter((t) => t !== 'spoke' && t !== 'topology:spoke'),
              'hub',
              'topology:hub',
              'promoted_to_hub',
            ])
          ),
          metadata: {
            ...(entry.metadata || {}),
            promotedFromId: entry.id,
            promotedBy: actor,
            promotedAt: new Date().toISOString(),
            scope: 'hub',
            topology: 'hub',
          },
        });
        sendJson(res, 200, {
          ok: true,
          message: 'Spoke memory promoted to Main Central Hub',
          memory: promoted,
        });
      } catch (e) {
        sendJson(res, 400, { ok: false, error: e.message });
      }
    });
    return;
  }
  if (req.url.startsWith('/api/team/dispatch') && req.method === 'POST') {
    const actor = getReqUserNode(req);
    const authVerdict = rebac.canAccess(actor, 'dispatch:run', 'resource:agent_runner');
    if (!authVerdict.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: dispatch:run required',
        path: authVerdict.path,
      });
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const taskText = payload.task || payload.prompt || payload.directive || '';
        const safetyCheck = validateDispatchSafety(taskText, payload);
        if (!safetyCheck.ok) {
          return sendJson(res, 400, safetyCheck);
        }
        const ingested = memory.ingestOperatorDispatch(payload);
        sendJson(res, 200, {
          ok: true,
          message: 'Operator dispatch delivered and ingested into Drisyon Memory',
          record: ingested,
          ...(safetyCheck.confirmed ? { safetyWarning: safetyCheck.warning } : {}),
        });
      } catch (e) {
        sendJson(res, 400, { ok: false, error: e.message });
      }
    });
    return;
  }
  // ── Agent dispatch: hands one task to one coding agent via
  // orchestration/agent-dispatch.sh, which does the real work (worktree,
  // allowed-tools, run logging into RUNS_FILE). This route only spawns it
  // and returns the run id immediately — the caller (n8n) polls /api/runs
  // for completion, same format readRuns() already understands. Script
  // runs under git-bash explicitly: server.js is an NSSM/LocalSystem
  // service, so PATH has no bash.
  if (req.url.startsWith('/api/dispatch/run') && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      let payload;
      try {
        payload = JSON.parse(body || '{}');
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: `bad JSON: ${e.message}` });
      }
      // ReBAC authorization check
      const actor =
        tenantActorOf(req);
      const dispatchAuth = rebac.canAccess(actor, 'dispatch:run', 'resource:agent_runner');
      if (!dispatchAuth.authorized) {
        return sendJson(res, 403, {
          ok: false,
          error: 'ReBAC authorization denied: lacking perm:dispatch',
          path: dispatchAuth.path,
        });
      }
      const r = await startDispatch(payload, { by: actorOf(req) });
      return sendJson(res, r.status, r.body);
    });
    return;
  }
  // ── Phase 3: Automated Agency Watchdog & Patrol Routes ──
  if (req.url.startsWith('/api/patrol/mantis') && req.method === 'POST') {
    const actor = getReqUserNode(req);
    const dispatchAuth = rebac.canAccess(actor, 'dispatch:run', 'resource:agent_runner');
    if (!dispatchAuth.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: dispatch:run required',
        path: dispatchAuth.path,
      });
    }
    const repo = path.basename(DASHBOARD_DIR);
    const repoPath = DASHBOARD_DIR;
    const task =
      'Automated security sweep: audit API authorization, verify ReBAC boundaries, and check tenant memory isolation.';
    const branch = `patrol/mantis-${Date.now()}`;
    spawnAgentDispatch({ agent: 'mantis', repo, repoPath, branch, task, by: actorOf(req) })
      .then((result) => {
        // Record in episodic memory
        try {
          memory.storeMemory({
            title: `Automated Mantis Security Sweep (${result.runId})`,
            content: `Mantis AppSec scan executed against repository ${repo}. Verification of ReBAC authorization and tenant isolation underway.`,
            category: 'security_audit',
            tenantId: actor.includes('drisyon') ? 'tenant:drisyon_core' : 'tenant:default',
            projectId: repo,
          });
        } catch (_) {}
        sendJson(res, 202, {
          ok: true,
          ...result,
          note: 'Mantis security sweep initiated; poll /api/runs for completion',
        });
      })
      .catch((err) =>
        sendJson(res, err.status || 500, {
          ok: false,
          error: `Mantis sweep failed: ${err.message}`,
        })
      );
    return;
  }

  if (req.url.startsWith('/api/patrol/digest') && req.method === 'POST') {
    const actor = getReqUserNode(req);
    const dispatchAuth = rebac.canAccess(actor, 'dispatch:run', 'resource:agent_runner');
    if (!dispatchAuth.authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'ReBAC authorization denied: dispatch:run required',
        path: dispatchAuth.path,
      });
    }
    const since = Date.now() - DIGEST_DAYS * 24 * 60 * 60 * 1000;
    const recent = (runs) => runs.filter((r) => Date.parse(r.started_at) >= since);
    const runsP = teamStore
      ? teamStore
          .teamRuns()
          .then((b) => b.runs)
          .catch(() => readRuns(RUNS_FILE, 1000).runs || [])
      : Promise.resolve(readRuns(RUNS_FILE, 1000).runs || []);
    Promise.all([computeCosts(DIGEST_DAYS, true), runsP])
      .then(([costs, runs]) => {
        const digestText = buildDigest({ costs, runs: recent(runs) });
        sendJson(res, 200, {
          ok: true,
          text: digestText,
          message: 'Weekly digest generated.',
        });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.url.startsWith('/api/patrol/status')) {
    const allRuns = readRuns(RUNS_FILE, 100).runs || [];
    const mantisRuns = allRuns.filter((r) => r.agent === 'mantis');
    const latestMantis = mantisRuns.length ? mantisRuns[0] : null;
    let daemonState = null;
    const stateFile = path.join(DASHBOARD_DIR, 'logs', 'patrol-state.json');
    if (fs.existsSync(stateFile)) {
      try {
        daemonState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      } catch (_) {}
    }
    return sendJson(res, 200, {
      ok: true,
      daemon: daemonState,
      latestMantisRun: latestMantis,
      timestamp: new Date().toISOString(),
    });
  }

  // --- Decision Cockpit & Traceability Timeline API ---
  if (req.url.startsWith('/api/cockpit/timeline')) {
    return sendJson(res, 200, {
      ok: true,
      ...cockpit.getTimeline(),
      handoffs: cockpit.getHandoffs(),
    });
  }

  if (req.url.startsWith('/api/cockpit/matrix')) {
    return sendJson(res, 200, {
      ok: true,
      matrix: cockpit.getTraceabilityMatrix(),
    });
  }

  // --- Direction & Intent Layer API ---
  if (req.url.startsWith('/api/direction/rules')) {
    if (req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const scope = parsedUrl.searchParams.get('scope');
      const targetId = parsedUrl.searchParams.get('targetId');
      const rules = directionLayer.getActiveRules({ scope, targetId });
      const usage = directionLayer.computeUsage();
      return sendJson(res, 200, { ok: true, rules, usage, budgets: directionLayer.BUDGETS });
    }

    if (req.method === 'POST') {
      const refused = promptWriteRefusal({ admin: isAdmin(req), headers: req.headers });
      if (refused) return sendJson(res, refused.status, { ok: false, error: refused.error });
      readJsonBody(req, 16 * 1024)
        .then((payload) => sendJson(res, 201, { ok: true, rule: directionLayer.addRule(payload) }))
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
      return;
    }
  }

  if (req.url.startsWith('/api/direction/rule/') && req.method === 'DELETE') {
    if (!isAdmin(req) || !isSameSiteJson({ headers: { ...req.headers, 'content-type': 'application/json' } })) {
      return sendJson(res, 403, { ok: false, error: 'admin only: direction rules go into every agent prompt' });
    }
    const id = req.url.split('/')[4]?.split('?')[0];
    const success = directionLayer.deactivateRule(id);
    return sendJson(res, success ? 200 : 404, { ok: success });
  }

  // --- Just-In-Time Skill Discovery API ---
  if (req.url.startsWith('/api/skills/match')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const task = parsedUrl.searchParams.get('task') || '';
    const files = (parsedUrl.searchParams.get('files') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const matches = skillLoader.matchSkills(task, files);
    return sendJson(res, 200, {
      ok: true,
      count: matches.length,
      matches: matches.map((m) => ({
        id: m.skill.id,
        name: m.skill.name,
        description: m.skill.description,
        score: m.score,
        matchedTriggers: m.matchedTriggers,
        matchedFiles: m.matchedFiles,
      })),
    });
  }

  if (req.url === '/api/skills' || req.url.startsWith('/api/skills?')) {
    const skills = skillLoader.loadAllSkills();
    return sendJson(res, 200, {
      ok: true,
      count: skills.length,
      skills: skills.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        triggers: s.triggers,
        filePatterns: s.filePatterns,
      })),
    });
  }

  // --- Adaptive Quality Gatekeeper API ---
  if (req.url.startsWith('/api/quality/evaluate') && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const evaluation = qualityGatekeeper.evaluate(payload);
        const rubricMarkdown = qualityGatekeeper.formatRubricMarkdown(evaluation);
        return sendJson(res, 200, {
          ok: true,
          evaluation,
          rubricMarkdown,
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    });
    return;
  }

  // --- Cognitive Blackboard API ---
  if (req.url === '/api/blackboard/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 4000\n\n');
    const unsubscribe = blackboard.subscribe((fact) => {
      res.write(`data: ${JSON.stringify(fact)}\n\n`);
    });
    req.on('close', () => unsubscribe());
    return;
  }

  if (req.url.startsWith('/api/blackboard/facts')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const scope = parsedUrl.searchParams.get('scope');
    const tag = parsedUrl.searchParams.get('tag');
    const limit = Number(parsedUrl.searchParams.get('limit')) || 30;
    const facts = blackboard.getRecentFacts({ limit, scope, tag });
    return sendJson(res, 200, { ok: true, count: facts.length, facts });
  }

  if (req.url.startsWith('/api/blackboard/post') && req.method === 'POST') {
    const refused = promptWriteRefusal({ admin: isAdmin(req), headers: req.headers });
    if (refused) return sendJson(res, refused.status, { ok: false, error: refused.error });
    readJsonBody(req, 16 * 1024)
      .then((payload) => sendJson(res, 201, { ok: true, fact: blackboard.postFact(payload) }))
      .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
    return;
  }

  return serveStaticFile(req, res);
}

const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split('?')[0];
  if (
    agentsGate.agentsBlocked({
      portalHasAccess: PORTAL_HAS_ACCESS,
      viaTunnel: accessGate.requiresAccess(req),
      url: req.url,
    })
  ) {
    return sendJson(res, 403, { ok: false, error: agentsGate.BLOCK_MESSAGE });
  }
  const isPublicAuth =
    urlPath === '/login' ||
    urlPath === '/logout' ||
    urlPath === '/api/auth/login' ||
    urlPath === '/api/auth/status' ||
    urlPath === '/api/auth/logout';
  const isStaticAsset = /\.(css|js|jpg|jpeg|png|gif|svg|ico|woff|woff2|ttf|map)$/i.test(urlPath);
  // 1. Allow public auth pages and static assets
  if (isPublicAuth || isStaticAsset) {
    return handleRequest(req, res);
  }

  // 2. Localhost requests bypass external auth
  if (!accessGate.requiresAccess(req)) {
    return handleRequest(req, res);
  }

  // 3. Who is it? A verified Cloudflare Access email names the person and
  // wins over the shared password session (identity.js); the session alone
  // still works where a portal has no Access app yet.
  const cfVerdict = await accessGate.verifyRequest(req);
  const who = identity.resolveUser({ accessVerdict: cfVerdict, sessionUser: auth.getSessionUser(req) });
  if (who) {
    req.sessionUser = who.user;
    req.authVia = who.via;
    return handleRequest(req, res);
  }

  // 5. Unauthenticated: return 401 for API, redirect to /login for pages
  if (req.url.startsWith('/api/')) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Authentication required. Please login with username and password at /login',
      loginUrl: '/login',
    });
  }

  const redirectParam = encodeURIComponent(req.url);
  res.writeHead(302, { Location: `/login?redirect=${redirectParam}` });
  return res.end();
});

server.listen(PORT, HOST, () => {
  console.log(`Arunachala dashboard server running at http://${HOST}:${PORT}`);
  console.log(`Serving files from: ${DASHBOARD_DIR}`);
});
