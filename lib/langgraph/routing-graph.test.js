'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoutingGraph } = require('./routing-graph');

test('routing graph blocks unsafe tasks unless confirmed', async () => {
  const graph = createRoutingGraph();
  const blocked = await graph.invoke({
    task: 'run git reset --hard and delete everything',
    confirmed: false,
  });
  assert.equal(blocked.route, 'blocked');
  assert.equal(blocked.safety.requiresConfirmation, true);
  assert.equal(blocked.difficulty, null);

  const allowed = await graph.invoke({
    task: 'run git reset --hard and delete everything',
    confirmed: true,
  });
  assert.notEqual(allowed.route, 'blocked');
  assert.equal(allowed.safety.ok, true);
});

test('routing graph routes routine docs to hermes, security to mantis, and complex refactors to claude', async () => {
  const graph = createRoutingGraph();

  const docs = await graph.invoke({
    task: 'fix typo in README.md',
    files: ['README.md'],
  });
  assert.equal(docs.route, 'hermes');

  const sec = await graph.invoke({
    task: 'audit SQL injection in auth handler',
  });
  assert.equal(sec.route, 'mantis');

  const hard = await graph.invoke({
    task: 'redesign distributed database schema migration for race condition concurrency',
    files: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js', 'g.js', 'h.js'],
  });
  assert.equal(hard.route, 'claude');
});
