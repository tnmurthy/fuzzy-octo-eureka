// orchestration/openclaw-bridge.js
//
// Read-only LOCAL bridge to the OpenClaw gateway (loopback ws/HTTP :18789).
// Surfaces a normalized status for the dashboards / cross-agent peers WITHOUT
// exposing the gateway publicly. NEVER reads, logs, or emits credential/secret
// values or agent-secret routes — only counts and safe metadata.
//
// Data sources (local only):
//   - `openclaw status --json`   rich status (agents, heartbeat, telemetry)
//   - GET :18789/health          lightweight liveness probe
//
// Usage:
//   node orchestration/openclaw-bridge.js            # full normalized status (JSON)
//   node orchestration/openclaw-bridge.js --health   # liveness only
//
// Env overrides:
//   OPENCLAW_GATEWAY_URL  (default http://127.0.0.1:18789)
//   OPENCLAW_CLI          (default "openclaw")
'use strict';

const { execFile } = require('child_process');
const http = require('http');

const GATEWAY = process.env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789';
const CLI = process.env.OPENCLAW_CLI || 'openclaw';

// --- liveness probe -------------------------------------------------------
function httpGet(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
  });
}

async function health() {
  try {
    const r = await httpGet(`${GATEWAY}/health`, 4000);
    return { up: r.status === 200, code: r.status };
  } catch (e) {
    return { up: false, code: 0, error: e.message };
  }
}

// --- rich status ----------------------------------------------------------
function runStatusJson() {
  return new Promise((resolve, reject) => {
    execFile(CLI, ['status', '--json'], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
    });
  });
}

// Normalize the large status blob to the compact fields a dashboard tile needs.
// Intentionally drops anything resembling credentials or agent-secret routes.
function normalize(raw) {
  const agents = (raw && raw.heartbeat && raw.heartbeat.agents) || [];
  const enabled = agents.filter((a) => a && a.enabled).length;
  return {
    runtimeVersion: (raw && raw.runtimeVersion) || null,
    gateway: { host: '127.0.0.1', port: 18789, loopbackOnly: true },
    agents: {
      total: agents.length,
      enabled,
      defaultAgentId: (raw && raw.heartbeat && raw.heartbeat.defaultAgentId) || null,
    },
    telemetry: (raw && raw.telemetry && raw.telemetry.disabled) ? 'disabled' : 'unknown',
    hostDesktop: (raw && raw.hostDesktop && raw.hostDesktop.state) || 'unknown',
    degradedSecrets: Array.isArray(raw && raw.degradedSecrets) ? raw.degradedSecrets.length : null,
  };
}

async function status() {
  const h = await health();
  let normalized = null, error = null;
  try {
    const raw = await runStatusJson();
    normalized = normalize(raw);
  } catch (e) {
    error = e.message;
  }
  return { source: 'openclaw', health: h, status: normalized, error, observedAt: new Date().toISOString() };
}

module.exports = { health, status, normalize, runStatusJson, GATEWAY, CLI };

// CLI entry
if (require.main === module) {
  const healthOnly = process.argv.includes('--health');
  const go = healthOnly ? health() : status();
  go.then((o) => { console.log(JSON.stringify(o, null, 2)); })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
