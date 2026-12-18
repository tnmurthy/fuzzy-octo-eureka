// freefall-bridge.test.js — TDD tests for admin-only Freefall Brain HTTP bridge.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const { createFreefallBridge, callControl, readFreefallConfig } = require('./freefall-bridge');

function mockRes() {
  return {
    statusCode: null,
    body: null,
  };
}

function makeHelpers(bodyObj = {}) {
  return {
    sendJson: (res, code, body) => {
      res.statusCode = code;
      res.body = body;
    },
    readJsonBody: async () => bodyObj,
  };
}

function makeReq(method, url, headers = {}) {
  return {
    method,
    url,
    headers: {
      host: 'drisyon.mytestbed.tech',
      origin: 'https://drisyon.mytestbed.tech',
      'content-type': 'application/json',
      ...headers,
    },
  };
}

test('ignores non-freefall routes', () => {
  const bridge = createFreefallBridge({ isAdmin: () => true, call: async () => ({ ok: true, value: {} }) });
  const handled = bridge.handle(makeReq('GET', '/api/telemetry'), mockRes(), makeHelpers());
  assert.equal(handled, false);
});

test('non-admin gets redacted status and 403 on all control endpoints', async () => {
  let called = false;
  const bridge = createFreefallBridge({
    isAdmin: () => false,
    call: async () => {
      called = true;
      return { ok: true, value: [] };
    },
  });

  const r1 = mockRes();
  assert.equal(bridge.handle(makeReq('GET', '/api/freefall/status'), r1, makeHelpers()), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(r1.statusCode, 200);
  assert.deepEqual(r1.body, { ok: true, admin: false, online: false, tasks: [] });
  assert.equal(called, false);

  for (const [method, url] of [
    ['POST', '/api/freefall/observe'],
    ['POST', '/api/freefall/run'],
    ['POST', '/api/freefall/stop'],
    ['GET', '/api/freefall/task?id=123'],
  ]) {
    const r = mockRes();
    assert.equal(bridge.handle(makeReq(method, url), r, makeHelpers({ text: 'hi' })), true);
    assert.equal(r.statusCode, 403, `${method} ${url} must reject non-admin`);
  }
});

test('POST endpoints reject cross-site or non-JSON requests even from admin', async () => {
  const bridge = createFreefallBridge({
    isAdmin: () => true,
    call: async () => ({ ok: true, value: {} }),
  });
  const r = mockRes();
  bridge.handle(
    makeReq('POST', '/api/freefall/run', { 'sec-fetch-site': 'cross-site' }),
    r,
    makeHelpers({ text: 'open Downloads' })
  );
  assert.equal(r.statusCode, 403);

  const r2 = mockRes();
  bridge.handle(
    makeReq('POST', '/api/freefall/observe', { 'content-type': 'text/plain' }),
    r2,
    makeHelpers({})
  );
  assert.equal(r2.statusCode, 403);
});

test('POST /api/freefall/run validates text/mode, defaults to dry-run, and forwards config provider', async () => {
  const seen = [];
  const bridge = createFreefallBridge({
    isAdmin: () => true,
    defaultProvider: 'openai-compatible:Qwen4-35B-A3B-4bit',
    defaultDecider: 'local',
    call: async (payload) => {
      seen.push(payload);
      return { ok: true, value: { task_id: 42 } };
    },
  });

  const badEmpty = mockRes();
  bridge.handle(makeReq('POST', '/api/freefall/run'), badEmpty, makeHelpers({ text: '   ' }));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(badEmpty.statusCode, 400);

  const badMode = mockRes();
  bridge.handle(makeReq('POST', '/api/freefall/run'), badMode, makeHelpers({ text: 'hi', mode: 'yolo' }));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(badMode.statusCode, 400);

  const good = mockRes();
  bridge.handle(makeReq('POST', '/api/freefall/run'), good, makeHelpers({ text: 'check downloads' }));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(good.statusCode, 200);
  assert.deepEqual(seen[0], {
    op: 'run_task',
    text: 'check downloads',
    mode: 'dry-run',
    provider: 'openai-compatible:Qwen4-35B-A3B-4bit',
    decider: 'local',
  });
  assert.equal(good.body.ok, true);
  assert.equal(good.body.task_id, 42);
  assert.equal(good.body.mode, 'dry-run');
});

test('POST /api/freefall/observe formats JPEG data URL and propagates 503 offline', async () => {
  const onlineBridge = createFreefallBridge({
    isAdmin: () => true,
    call: async () => ({
      ok: true,
      value: { seq: 9, mode: 'guide', label: 'Listening', tasks: [], jpeg: 'AQID' },
    }),
  });
  const okRes = mockRes();
  onlineBridge.handle(makeReq('POST', '/api/freefall/observe'), okRes, makeHelpers({}));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.seq, 9);
  assert.equal(okRes.body.jpegDataUrl, 'data:image/jpeg;base64,AQID');

  const offBridge = createFreefallBridge({
    isAdmin: () => true,
    call: async () => ({ ok: false, status: 503, error: 'Freefall Brain is offline' }),
  });
  const offRes = mockRes();
  offBridge.handle(makeReq('POST', '/api/freefall/observe'), offRes, makeHelpers({}));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(offRes.statusCode, 503);
});

test('readFreefallConfig reads provider and decider from config.toml safely', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-cfg-'));
  const cfgPath = path.join(dir, 'config.toml');
  fs.writeFileSync(
    cfgPath,
    'provider = "openai-compatible:Qwen4-35B-A3B-4bit"\ndecider = "local"\nstt = "whisper:small"\n'
  );
  const cfg = readFreefallConfig(cfgPath);
  assert.deepEqual(cfg, { provider: 'openai-compatible:Qwen4-35B-A3B-4bit', decider: 'local' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(readFreefallConfig(path.join(dir, 'missing.toml')), { provider: null, decider: null });
});

test('GET /api/freefall/task and POST /api/freefall/stop validate id and forward control ops', async () => {
  const seen = [];
  const bridge = createFreefallBridge({
    isAdmin: () => true,
    call: async (payload) => {
      seen.push(payload);
      if (payload.op === 'task_status') return { ok: true, value: { task_id: payload.id, state: 'completed' } };
      return { ok: true, value: { stopped: true } };
    },
  });

  const badId = mockRes();
  bridge.handle(makeReq('GET', '/api/freefall/task?id=abc'), badId, makeHelpers());
  assert.equal(badId.statusCode, 400);

  const okTask = mockRes();
  bridge.handle(makeReq('GET', '/api/freefall/task?id=77'), okTask, makeHelpers());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(okTask.statusCode, 200);
  assert.equal(okTask.body.task.state, 'completed');

  const okStop = mockRes();
  bridge.handle(makeReq('POST', '/api/freefall/stop'), okStop, makeHelpers({}));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(okStop.statusCode, 200);
  assert.deepEqual(seen, [{ op: 'task_status', id: 77 }, { op: 'stop' }]);
});

test('callControl speaks newline-delimited JSON over socket streams', async () => {
  const makeFakeConnect = (replyObj, { emitError = false } = {}) => () => {
    const stream = new PassThrough();
    stream.setTimeout = () => {};
    stream.destroy = () => {};
    const origWrite = stream.write.bind(stream);
    stream.write = (chunk) => {
      const req = JSON.parse(String(chunk).trim());
      if (req.op === 'tasks') stream.end(`${JSON.stringify(replyObj)}\n`);
      return origWrite(chunk);
    };
    process.nextTick(() => {
      if (emitError) stream.emit('error', new Error('ENOENT'));
      else stream.emit('connect');
    });
    return stream;
  };

  const ok = await callControl('/tmp/fake.sock', { op: 'tasks' }, {
    connect: makeFakeConnect({ value: [{ task_id: 7 }] }),
  });
  assert.deepEqual(ok, { ok: true, value: [{ task_id: 7 }] });

  const off = await callControl('/tmp/fake.sock', { op: 'tasks' }, {
    connect: makeFakeConnect({ offline: true }),
  });
  assert.equal(off.ok, false);
  assert.equal(off.status, 503);

  const missing = await callControl('/tmp/none.sock', { op: 'tasks' }, {
    connect: makeFakeConnect({}, { emitError: true }),
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 503);
});
