'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pickAgent, parseRepoMap, buildClickUpTaskPrompt, createClickUpPoller } = require('./clickup-poller');
const { saveCache } = require('./clickup-sync');

test('buildClickUpTaskPrompt includes priority, due date, and parent task metadata', () => {
  const prompt = buildClickUpTaskPrompt(
    {
      clickupId: 'abc1',
      project: 'AI Agents in FinTech',
      task: 'Add guardrail check',
      link: 'https://app.clickup.com/t/abc1',
      priority: { id: 1, level: 'urgent' },
      dueDate: '2026-12-30',
      parentId: 'cu-parent1',
      description: 'Verify inputs.',
    },
    'fuzzy-octo-eureka'
  );
  assert.match(prompt, /Priority: urgent/);
  assert.match(prompt, /Due date: 2026-12-30/);
  assert.match(prompt, /Parent task: cu-parent1/);
});

test('pickAgent reads agent:<name>, specialist:<slug>, and agent:confirmed', () => {
  assert.deepEqual(pickAgent(['agent:claude', 'specialist:engineering-code-reviewer', 'agent:confirmed'], 'hermes'), {
    agent: 'claude',
    confirmed: true,
    specialist: 'engineering-code-reviewer',
  });
  assert.deepEqual(pickAgent([], 'hermes'), { agent: 'hermes', confirmed: false, specialist: null });
});

test('parseRepoMap resolves per-list repo overrides with fallback', () => {
  const map = parseRepoMap('1301230000002597=cautious-ghar, 901617573356=fuzzy-octo-eureka', 'fallback');
  assert.equal(map.resolve('1301230000002597'), 'cautious-ghar');
  assert.equal(map.resolve('901617573356'), 'fuzzy-octo-eureka');
  assert.equal(map.resolve('unknown'), 'fallback');
});

test('clickup poller dispatches authorized agent:ready task and reconciles completion', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-poller-'));
  const cacheFile = path.join(tmpDir, 'clickup-tasks.json');
  try {
    let state = { active: {} };
    let runs = [];
    const actions = [];
    const clickup = {
      async removeTag(id, tag) {
        actions.push(['rm', id, tag]);
      },
      async addTag(id, tag) {
        actions.push(['add', id, tag]);
      },
      async updateTask(id, patch) {
        actions.push(['update', id, patch]);
      },
      async comment(id, text) {
        actions.push(['comment', id, text]);
      },
    };
    const dispatched = [];
    const poller = createClickUpPoller({
      clickup,
      dispatch: async (payload) => {
        dispatched.push(payload);
        return { runId: 'run-1' };
      },
      readRuns: () => runs,
      loadState: () => state,
      saveState: (s) => {
        state = s;
      },
      listIds: ['901617573356'],
      cacheFile,
      ownerId: '100927527',
      syncCache: async ({ cacheFile: cf }) => {
        saveCache(cf, {
          syncedAt: '2026-12-27T00:00:00.000Z',
          lists: [],
          errors: [],
          tasks: [
            {
              id: 'cu-t1',
              clickupId: 't1',
              clickupListId: '901617573356',
              task: 'Allowed task',
              description: 'Implement feature',
              project: 'Engineering Projects',
              tags: ['agent:ready', 'agent:claude'],
              creatorId: '100927527',
              status: 'intake',
            },
            {
              id: 'cu-t2',
              clickupId: 't2',
              clickupListId: '901617573356',
              task: 'Unauthorized task',
              tags: ['agent:ready'],
              creatorId: '999999',
              status: 'intake',
            },
          ],
        });
        return { ok: true, count: 2, errors: [] };
      },
      log: () => {},
    });

    await poller.tick();
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].agent, 'claude');
    assert.equal(dispatched[0].taskId, 'cu-t1');
    assert.equal(dispatched[0].branch, 'clickup/t1');
    assert.ok(state.active['run-1']);

    // Simulate run finishing with commits and passing eval score
    runs = [
      {
        id: 'run-1',
        status: 'done',
        commits_ahead: 2,
        eval_score: 88,
        gate_verdict: 'APPROVED',
      },
    ];
    await poller.reconcileActive(runs);
    assert.equal(Object.keys(state.active).length, 0);
    assert.ok(actions.some((a) => a[0] === 'add' && a[1] === 't1' && a[2] === 'agent:review'));
    assert.ok(actions.some((a) => a[0] === 'update' && a[1] === 't1' && a[2].status === 'in review'));
    assert.ok(actions.some((a) => a[0] === 'comment' && a[1] === 't1' && /88\/100/.test(a[2])));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
