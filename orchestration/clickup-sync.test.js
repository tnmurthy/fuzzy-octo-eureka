'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  DEFAULT_LISTS,
  parseListIds,
  isClickUpTaskId,
  stripClickUpPrefix,
  clickUpStatusToPipeline,
  pipelineToClickUpStatus,
  normalizeTask,
  toKanbanColumns,
  mergeColumns,
  syncClickUpCache,
  loadCache,
  patchCachedTask,
  flattenDocPages,
  syncClickUpDocsToMemory,
} = require('./clickup-sync');

test('parseListIds falls back to the 10 default lists', () => {
  assert.equal(parseListIds('').length, DEFAULT_LISTS.length);
  assert.equal(parseListIds('').length, 10);
  assert.deepEqual(parseListIds('123, 456'), ['123', '456']);
});

test('ClickUp task id helpers distinguish cu- ids from UUIDs and TASK ids', () => {
  assert.equal(isClickUpTaskId('cu-86cx123ab'), true);
  assert.equal(isClickUpTaskId('TASK-1695'), false);
  assert.equal(isClickUpTaskId('550e8400-e29b-41d4-a716-446655440000'), false);
  assert.equal(stripClickUpPrefix('cu-86cx123ab'), '86cx123ab');
});

test('status mappings cover all 6 pipeline stages and hide cancelled', () => {
  assert.equal(clickUpStatusToPipeline('backlog'), 'intake');
  assert.equal(clickUpStatusToPipeline('scoping'), 'planning');
  assert.equal(clickUpStatusToPipeline('in design'), 'planning');
  assert.equal(clickUpStatusToPipeline('ready for development'), 'planning');
  assert.equal(clickUpStatusToPipeline('in development'), 'in_execution');
  assert.equal(clickUpStatusToPipeline('testing'), 'verification');
  assert.equal(clickUpStatusToPipeline('in review'), 'human_review');
  assert.equal(clickUpStatusToPipeline('shipped'), 'done');
  assert.equal(clickUpStatusToPipeline('cancelled'), null);

  assert.equal(pipelineToClickUpStatus('intake'), 'backlog');
  assert.equal(pipelineToClickUpStatus('planning'), 'scoping');
  assert.equal(pipelineToClickUpStatus('in_execution'), 'in development');
  assert.equal(pipelineToClickUpStatus('verification'), 'testing');
  assert.equal(pipelineToClickUpStatus('human_review'), 'in review');
  assert.equal(pipelineToClickUpStatus('done'), 'shipped');
});

test('normalizeTask, toKanbanColumns, and mergeColumns preserve unique cards', () => {
  const norm = normalizeTask(
    {
      id: '86cx1',
      name: 'Wire ClickUp poller',
      status: { status: 'in review' },
      list: { id: '901617573356', name: 'Engineering Projects' },
      tags: [{ name: 'agent:ready' }],
      creator: { id: 100927527 },
      assignees: [{ username: 'Sri' }],
      url: 'https://app.clickup.com/t/86cx1',
    },
    '901617573356'
  );
  assert.equal(norm.id, 'cu-86cx1');
  assert.equal(norm.status, 'human_review');
  assert.equal(norm.decision, 'sovereign');
  assert.equal(norm.creatorId, '100927527');
  assert.deepEqual(norm.tags, ['agent:ready']);

  const cuCols = toKanbanColumns([norm]);
  assert.equal(cuCols.human_review.length, 1);

  const merged = mergeColumns(
    { intake: [{ id: 'TASK-1', task: 'Local' }], human_review: [cuCols.human_review[0]] },
    cuCols
  );
  assert.equal(merged.intake.length, 1);
  assert.equal(merged.human_review.length, 1); // deduplicated
});

test('syncClickUpCache writes atomic cache and patchCachedTask updates it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-sync-'));
  const cacheFile = path.join(tmpDir, 'clickup-tasks.json');
  try {
    const client = {
      async listAllTasks(listId) {
        if (listId === 'bad-list') throw new Error('HTTP 404');
        return [
          {
            id: 't100',
            name: 'Active task',
            status: { status: 'backlog' },
            list: { id: listId, name: 'Engineering Projects' },
          },
          {
            id: 't101',
            name: 'Cancelled task',
            status: { status: 'cancelled' },
            list: { id: listId, name: 'Engineering Projects' },
          },
        ];
      },
    };
    const res = await syncClickUpCache({
      client,
      listIds: ['901617573356', 'bad-list'],
      cacheFile,
      now: () => 1700000000000,
    });
    assert.equal(res.ok, true);
    assert.equal(res.count, 1);
    assert.equal(res.errors.length, 1);

    const loaded = loadCache(cacheFile);
    assert.equal(loaded.tasks[0].id, 'cu-t100');

    const updated = patchCachedTask(cacheFile, 'cu-t100', {
      status: 'in_execution',
      clickupStatus: 'in development',
    });
    assert.equal(updated.status, 'in_execution');
    assert.equal(loadCache(cacheFile).tasks[0].clickupStatus, 'in development');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeTask extracts priority, dueDate, and subtask parent and sorts columns', () => {
  const lowLate = normalizeTask(
    {
      id: 'low1',
      name: 'Low later',
      status: { status: 'backlog' },
      priority: { id: '4', priority: 'low' },
      due_date: String(Date.parse('2026-12-30T00:00:00Z')),
    },
    '901617573356'
  );
  const urgentSub = normalizeTask(
    {
      id: 'urg1',
      name: 'Urgent subtask',
      status: { status: 'backlog' },
      priority: { id: '1', priority: 'urgent' },
      due_date: String(Date.parse('2026-12-28T00:00:00Z')),
      parent: 'parent99',
    },
    '901617573356'
  );
  assert.deepEqual(urgentSub.priority, { id: 1, level: 'urgent' });
  assert.equal(urgentSub.dueDate, '2026-12-28');
  assert.equal(urgentSub.parentId, 'cu-parent99');
  assert.equal(urgentSub.isSubtask, true);

  const cols = toKanbanColumns([lowLate, urgentSub]);
  assert.deepEqual(
    cols.intake.map((c) => c.id),
    ['cu-urg1', 'cu-low1']
  );
});

test('syncClickUpDocsToMemory flattens pages and dedupes across repeated syncs', async () => {
  assert.equal(
    flattenDocPages([{ id: 'p1', name: 'Root', content: 'A', pages: [{ id: 'p2', name: 'Child', content: 'B' }] }])
      .length,
    2
  );

  let pageText = 'Version 1';
  let saves = 0;
  const memory = {
    episodicMemory: [],
    _computeVector: () => [1, 0],
    storeMemory(rec) {
      const entry = { id: `m-${this.episodicMemory.length + 1}`, ...rec };
      this.episodicMemory.unshift(entry);
      saves++;
      return entry;
    },
    saveToDisk() {
      saves++;
    },
  };
  const client = {
    async listDocs() {
      return [
        { id: 'doc1', name: 'SOPs' },
        { id: 'docEmpty', name: 'Empty' },
      ];
    },
    async getDocPages(_ws, id) {
      if (id === 'docEmpty') return [{ id: 'e1', name: 'Blank', content: '   ' }];
      return [{ id: 'p1', name: 'Overview', content: pageText }];
    },
  };

  const r1 = await syncClickUpDocsToMemory({ client, workspaceId: 'ws1', memory });
  assert.equal(r1.added, 1);
  assert.equal(r1.skipped, 1);
  assert.equal(memory.episodicMemory.length, 1);

  const r2 = await syncClickUpDocsToMemory({ client, workspaceId: 'ws1', memory });
  assert.equal(r2.unchanged, 1);
  assert.equal(memory.episodicMemory.length, 1);

  pageText = 'Version 2';
  const r3 = await syncClickUpDocsToMemory({ client, workspaceId: 'ws1', memory });
  assert.equal(r3.updated, 1);
  assert.equal(memory.episodicMemory.length, 1);
  assert.match(memory.episodicMemory[0].content, /Version 2/);
  assert.ok(saves >= 2);
});
