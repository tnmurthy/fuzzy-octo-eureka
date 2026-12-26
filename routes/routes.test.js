'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createInvoicingRoutes } = require('./invoicing-routes');
const { createMemoryRoutes } = require('./memory-routes');
const { createDevRoutes } = require('./dev-routes');

function mockReq(url, method = 'GET', bodyObj = null) {
  const r = Readable.from(bodyObj ? [JSON.stringify(bodyObj)] : []);
  r.url = url;
  r.method = method;
  r.headers = {};
  return r;
}

function captureRes() {
  const out = { status: null, body: null };
  return {
    out,
    sendJson(_res, status, body) {
      out.status = status;
      out.body = body;
    },
  };
}

test('invoicing-routes handles templates and returns false for unrelated URLs', () => {
  const { out, sendJson } = captureRes();
  const handle = createInvoicingRoutes({
    DASHBOARD_DIR: '/tmp',
    RUNS_FILE: '/tmp/runs.jsonl',
    AI_CALLS_FILE: '/tmp/ai.jsonl',
    resolveTasksFile: () => '/tmp/TASKS.md',
    getInvoicingSummary: () => ({ ok: true }),
    SOW_TEMPLATES: [{ id: 'sow-1' }],
    generateMilestoneSOW: (b) => b,
    estimateOnboardingMargin: (b) => b,
    readJsonBody: async () => ({}),
    sendJson,
  });

  assert.equal(handle(mockReq('/api/other'), {}), false);
  assert.equal(handle(mockReq('/api/invoicing/templates'), {}), true);
  assert.equal(out.status, 200);
  assert.equal(out.body.templates.length, 1);
});

test('memory-routes blocks tenant=* for non-admins and allows invariants', () => {
  const { out, sendJson } = captureRes();
  const handle = createMemoryRoutes({
    memory: {
      proceduralInvariants: [{ id: 'DEC-001' }],
      episodicMemory: [],
      getClusters: () => [],
      clusterSearch: () => ({ results: [] }),
    },
    rebac: { canAccess: () => ({ authorized: true }) },
    teamStore: null,
    searchMemory: async () => ({ ranker: 'keyword', results: [] }),
    getReqUserNode: () => 'user:guest',
    isAdmin: () => false,
    readJsonBody: async () => ({}),
    sendJson,
  });

  assert.equal(handle(mockReq('/api/memory/search?q=test&tenant=*'), {}), true);
  assert.equal(out.status, 403);
  assert.match(out.body.error, /admin access/);

  assert.equal(handle(mockReq('/api/memory/invariants'), {}), true);
  assert.equal(out.status, 200);
  assert.equal(out.body.invariants[0].id, 'DEC-001');
});

test('dev-routes returns false for non-/api/dev POST and rejects unauthorized actors', () => {
  const { out, sendJson } = captureRes();
  const handle = createDevRoutes({
    DASHBOARD_DIR: '/tmp',
    RUNS_FILE: '/tmp/runs.jsonl',
    AI_CALLS_FILE: '/tmp/ai.jsonl',
    OLLAMA_HOST: '127.0.0.1',
    OLLAMA_PORT: 11434,
    PERSONA_MODEL: 'gemma3:4b',
    rebac: { canAccess: () => ({ authorized: false, path: [] }) },
    getReqUserNode: () => 'user:guest',
    readJsonBody: async () => ({}),
    sendJson,
    recordAiCall: () => {},
    resolveRepoPath: () => null,
    dispatchMemories: async () => [],
    readRuns: () => ({ runs: [] }),
    readCalls: () => [],
    resolveTasksFile: () => '/tmp/TASKS.md',
    searchMemory: async () => ({ results: [] }),
    memory: { episodicMemory: [] },
  });

  assert.equal(handle(mockReq('/api/dev/spec', 'GET'), {}), false);
  assert.equal(handle(mockReq('/api/dev/spec', 'POST'), {}), true);
  assert.equal(out.status, 403);
});
