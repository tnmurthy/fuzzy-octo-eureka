'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClickUpClient } = require('./clickup-client');

function fakeFetch(handler) {
  return async (url, opts) => {
    const res = await handler(url, opts);
    const bodyText = res.body === undefined ? '' : JSON.stringify(res.body);
    return {
      ok: (res.status || 200) >= 200 && (res.status || 200) < 300,
      status: res.status || 200,
      text: async () => bodyText,
    };
  };
}

test('createClickUpClient requires token', () => {
  assert.throws(() => createClickUpClient({ token: '' }), /CLICKUP_API_TOKEN/);
});

test('getUser and listAllTasks paginate and send Authorization header', async () => {
  const seen = [];
  const client = createClickUpClient({
    token: 'pk_secret_test',
    api: 'https://clickup.test/api/v2',
    fetchImpl: fakeFetch((url, opts) => {
      seen.push({ url, method: opts.method, auth: opts.headers.Authorization });
      if (url.endsWith('/user')) return { body: { user: { id: 123, username: 'owner' } } };
      if (url.includes('page=0')) return { body: { tasks: [{ id: 'a' }], last_page: false } };
      return { body: { tasks: [{ id: 'b' }], last_page: true } };
    }),
  });

  const user = await client.getUser();
  assert.equal(user.id, 123);

  const tasks = await client.listAllTasks('901617573356', { includeClosed: true });
  assert.deepEqual(
    tasks.map((t) => t.id),
    ['a', 'b']
  );
  assert.equal(seen[0].auth, 'pk_secret_test');
  assert.equal(seen[1].method, 'GET');
  assert.match(seen[1].url, /include_closed=true/);
});

test('removeTag ignores 404 and errors never leak token', async () => {
  const client = createClickUpClient({
    token: 'pk_never_leak_me',
    api: 'https://clickup.test/api/v2',
    fetchImpl: fakeFetch((url, opts) => {
      if (opts.method === 'DELETE') return { status: 404, body: { err: 'Tag not found' } };
      return { status: 401, body: { err: 'Token invalid' } };
    }),
  });

  await client.removeTag('t1', 'agent:ready'); // should not throw

  await assert.rejects(
    () => client.getTask('t1'),
    (err) => {
      assert.equal(err.status, 401);
      assert.doesNotMatch(err.message, /pk_never_leak_me/);
      return true;
    }
  );
});

test('createTask, updateTask, addTag, getComments, and comment send expected payloads', async () => {
  const calls = [];
  const client = createClickUpClient({
    token: 'pk_ok',
    api: 'https://clickup.test/api/v2',
    fetchImpl: fakeFetch((url, opts) => {
      calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
      if (opts.method === 'GET' && url.endsWith('/comment')) {
        return { body: { comments: [{ id: 'c1', comment_text: 'hi' }, { id: 'c2', comment_text: 'yo' }] } };
      }
      return { body: { id: 'task1' } };
    }),
  });

  await client.createTask('list1', { name: 'Build sync', status: 'backlog', tags: ['agent:ready'] });
  await client.updateTask('task1', { status: 'in review' });
  await client.addTag('task1', 'agent:review');
  await client.comment('task1', 'Done');
  const comments = await client.getComments('task1', 1);

  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body.name, 'Build sync');
  assert.deepEqual(calls[0].body.tags, ['agent:ready']);
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].body.status, 'in review');
  assert.match(calls[2].url, /\/task\/task1\/tag\/agent%3Areview$/);
  assert.equal(calls[3].body.comment_text, 'Done');
  assert.equal(comments.length, 1);
  assert.equal(comments[0].id, 'c1');
});

test('listDocs and getDocPages call ClickUp API v3 endpoints', async () => {
  const seen = [];
  const client = createClickUpClient({
    token: 'pk_v3_test',
    api: 'https://clickup.test/api/v2',
    fetchImpl: fakeFetch((url) => {
      seen.push(url);
      if (url.endsWith('/pages')) return { body: [{ id: 'p1', name: 'Intro', content: 'Hello docs' }] };
      return { body: { docs: [{ id: 'd1', name: 'Runbook' }] } };
    }),
  });

  const docs = await client.listDocs('90161410386');
  const pages = await client.getDocPages('90161410386', 'd1');

  assert.equal(docs.length, 1);
  assert.equal(pages[0].name, 'Intro');
  assert.match(seen[0], /^https:\/\/clickup\.test\/api\/v3\/workspaces\/90161410386\/docs\?/);
  assert.match(seen[1], /^https:\/\/clickup\.test\/api\/v3\/workspaces\/90161410386\/docs\/d1\/pages$/);
});
