'use strict';

// Tests for the read-only OpenClaw bridge (orchestration/openclaw-bridge.js).
// normalize() is the pure contract the dashboard tile depends on, so it is the
// thing under test. The subprocess/HTTP paths are covered by a live smoke run
// (`node orchestration/openclaw-bridge.js`) rather than a flaky unit test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalize } = require('../orchestration/openclaw-bridge');

test('normalize: maps a status blob to the compact tile shape', () => {
  const raw = {
    runtimeVersion: '2026.11.4',
    heartbeat: {
      defaultAgentId: 'main',
      agents: [
        { agentId: 'main', enabled: true, every: '30m' },
        { agentId: 'radar', enabled: false },
        { agentId: 'sales-assistant', enabled: true },
      ],
    },
    telemetry: { disabled: true },
    hostDesktop: { enabled: false, state: 'disabled' },
    degradedSecrets: [{ route: 'a' }, { route: 'b' }],
  };
  const n = normalize(raw);
  assert.equal(n.runtimeVersion, '2026.11.4');
  assert.equal(n.gateway.loopbackOnly, true);
  assert.deepEqual(n.gateway, { host: '127.0.0.1', port: 18789, loopbackOnly: true });
  assert.equal(n.agents.total, 3);
  assert.equal(n.agents.enabled, 2); // main + sales-assistant
  assert.equal(n.agents.defaultAgentId, 'main');
  assert.equal(n.telemetry, 'disabled');
  assert.equal(n.hostDesktop, 'disabled');
  assert.equal(n.degradedSecrets, 2);
});

test('normalize: tolerates a missing/partial blob without throwing', () => {
  const n = normalize({});
  assert.equal(n.runtimeVersion, null);
  assert.equal(n.agents.total, 0);
  assert.equal(n.agents.enabled, 0);
  assert.equal(n.agents.defaultAgentId, null);
  assert.equal(n.telemetry, 'unknown');
  assert.equal(n.hostDesktop, 'unknown');
  assert.equal(n.degradedSecrets, null);
});

test('normalize: never emits a secret route or credential value', () => {
  const raw = {
    heartbeat: { agents: [{ agentId: 'main', enabled: true }] },
    degradedSecrets: [{ route: 'secrets/x', value: 'DO_NOT_LEAK' }],
    credentials: { apiKey: 'DO_NOT_LEAK' },
  };
  const n = normalize(raw);
  const dumped = JSON.stringify(n);
  assert.ok(!dumped.includes('DO_NOT_LEAK'), 'no credential value leaked');
  assert.ok(!dumped.includes('secrets/x'), 'no secret route leaked');
  assert.equal(n.degradedSecrets, 1); // only the count survives
});
