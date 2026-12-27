'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createInvoicingRoutes } = require('./invoicing-routes');
const { createMemoryRoutes } = require('./memory-routes');
const { createDevRoutes } = require('./dev-routes');
const { createClickUpRoutes, isAllowedWorkflowTag } = require('./clickup-routes');
const clickupSync = require('../orchestration/clickup-sync');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

async function flush() {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

test('clickup-routes enforces team portal, workflow tag allowlist, comments, and task read', async () => {
  assert.equal(isAllowedWorkflowTag('agent:ready'), true);
  assert.equal(isAllowedWorkflowTag('specialist:engineering-code-reviewer'), true);
  assert.equal(isAllowedWorkflowTag('agent:running'), false);
  assert.equal(isAllowedWorkflowTag('random-tag'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-routes-'));
  const cacheFile = path.join(tmpDir, 'clickup-tasks.json');
  try {
    clickupSync.saveCache(cacheFile, {
      syncedAt: '2026-12-27T00:00:00.000Z',
      lists: [],
      errors: [],
      tasks: [
        {
          id: 'cu-abc123',
          clickupId: 'abc123',
          clickupListId: '901617573356',
          clickupStatus: 'backlog',
          status: 'intake',
          task: 'Test task',
          tags: [],
        },
      ],
    });

    const audit = [];
    const cuCalls = [];
    const clickupClient = {
      async getTask(id) {
        cuCalls.push(['getTask', id]);
        return {
          id,
          name: 'Test task',
          description: 'Full description',
          status: { status: 'backlog' },
          list: { id: '901617573356', name: 'Engineering Projects' },
          tags: [{ name: 'agent:ready' }],
        };
      },
      async getComments(id) {
        cuCalls.push(['getComments', id]);
        return [{ id: 'cm1', comment_text: 'Hello', user: { username: 'Sri' }, date: '1700000000000' }];
      },
      async comment(id, text) {
        cuCalls.push(['comment', id, text]);
        return { id: 'cm2' };
      },
      async addTag(id, tag) {
        cuCalls.push(['addTag', id, tag]);
      },
      async removeTag(id, tag) {
        cuCalls.push(['removeTag', id, tag]);
      },
      async listDocs() {
        return [{ id: 'd1', name: 'Runbook' }];
      },
      async getDocPages() {
        return [{ id: 'p1', name: 'Page 1', content: 'Docs content' }];
      },
    };
    const memory = {
      episodicMemory: [],
      _computeVector: () => [1, 0],
      storeMemory(rec) {
        const entry = { id: 'm1', ...rec };
        this.episodicMemory.push(entry);
        return entry;
      },
      saveToDisk() {},
    };

    const readJsonBody = async (req) => {
      let s = '';
      for await (const c of req) s += c;
      return s ? JSON.parse(s) : {};
    };

    // Non-team portal returns 404
    const drisyonCapture = captureRes();
    const drisyonHandle = createClickUpRoutes({
      PORTAL: 'drisyon',
      clickupClient,
      clickupSync,
      CLICKUP_CACHE_FILE: cacheFile,
      CLICKUP_LIST_IDS: ['901617573356'],
      readJsonBody,
      sendJson: drisyonCapture.sendJson,
    });
    assert.equal(drisyonHandle(mockReq('/api/clickup/status', 'GET'), {}), true);
    assert.equal(drisyonCapture.out.status, 404);

    // Team portal routes
    const cap = captureRes();
    const handle = createClickUpRoutes({
      PORTAL: 'team',
      clickupClient,
      clickupSync,
      CLICKUP_CACHE_FILE: cacheFile,
      CLICKUP_LIST_IDS: ['901617573356'],
      CLICKUP_WORKSPACE_ID: '90161410386',
      memory,
      tenantActorOf: () => 'user:sriad',
      recordTaskTransitionAudit: (...args) => audit.push(args),
      readJsonBody,
      sendJson: cap.sendJson,
    });

    assert.equal(handle(mockReq('/api/tasks', 'GET'), {}), false);

    // Reject non cu- id
    handle(mockReq('/api/clickup/tasks/TASK-123', 'GET'), {});
    assert.equal(cap.out.status, 400);

    // GET task + comments
    handle(mockReq('/api/clickup/tasks/cu-abc123', 'GET'), {});
    await flush();
    assert.equal(cap.out.status, 200);
    assert.equal(cap.out.body.task.description, 'Full description');
    assert.equal(cap.out.body.comments[0].user, 'Sri');

    // POST comment validation & success
    handle(mockReq('/api/clickup/tasks/cu-abc123/comment', 'POST', { text: '   ' }), {});
    await flush();
    assert.equal(cap.out.status, 400);

    handle(mockReq('/api/clickup/tasks/cu-abc123/comment', 'POST', { text: 'QA checklist attached' }), {});
    await flush();
    assert.equal(cap.out.status, 201);
    assert.equal(cap.out.body.comment.id, 'cm2');

    // POST tag rejects disallowed tag, accepts allowlisted tag and updates cache
    handle(mockReq('/api/clickup/tasks/cu-abc123/tag', 'POST', { tag: 'agent:running' }), {});
    await flush();
    assert.equal(cap.out.status, 400);

    handle(mockReq('/api/clickup/tasks/cu-abc123/tag', 'POST', { tag: 'agent:ready', action: 'add' }), {});
    await flush();
    assert.equal(cap.out.status, 200);
    assert.deepEqual(cap.out.body.tags, ['agent:ready']);
    assert.deepEqual(clickupSync.loadCache(cacheFile).tasks[0].tags, ['agent:ready']);

    handle(mockReq('/api/clickup/tasks/cu-abc123/tag', 'POST', { tag: 'agent:ready', action: 'remove' }), {});
    await flush();
    assert.equal(cap.out.status, 200);
    assert.deepEqual(cap.out.body.tags, []);
    assert.equal(audit.length, 3);

    // POST docs/sync ingests ClickUp Docs v3 into memory engine
    handle(mockReq('/api/clickup/docs/sync', 'POST'), {});
    await flush();
    assert.equal(cap.out.status, 200);
    assert.equal(cap.out.body.added, 1);
    assert.equal(memory.episodicMemory.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
