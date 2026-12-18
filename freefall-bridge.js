// freefall-bridge.js - Admin-only HTTP bridge to Freefall Brain's local control socket.
'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { isSameSiteJson } = require('./agents-api');

const MAX_BODY = 16 * 1024;
const MAX_TASK_TEXT = 1000;
const DEFAULT_TIMEOUT_MS = 8000;
const VALID_MODES = new Set(['dry-run', 'background', 'guide', 'drive']);

/**
 * Default path to Freefall Brain's POSIX control socket (~/.freefall/control-<port>.sock).
 * @param {number} [port=8765]
 * @returns {string}
 */
function defaultSocketPath(port = Number(process.env.FREEFALL_PORT) || 8765) {
  return path.join(os.homedir(), '.freefall', `control-${port}.sock`);
}

/**
 * Reads `provider` and `decider` from Freefall's config.toml when available.
 * @param {string} [configPath]
 * @returns {{ provider: string | null, decider: string | null }}
 */
function readFreefallConfig(configPath = path.join(os.homedir(), '.config', 'freefall', 'config.toml')) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const matchStr = (key) => {
      const m = raw.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, 'm'));
      return m ? m[1].trim() : null;
    };
    return { provider: matchStr('provider'), decider: matchStr('decider') };
  } catch (_) {
    return { provider: null, decider: null };
  }
}

/**
 * Sends a single newline-delimited JSON control command over Freefall's Unix socket.
 * @param {string} socketPath
 * @param {object} payload
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: true, value: any } | { ok: false, status: number, error: string }>}
 */
function callControl(socketPath, payload, { timeoutMs = DEFAULT_TIMEOUT_MS, connect = net.createConnection } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let buf = '';
    const finish = (out) => {
      if (settled) return;
      settled = true;
      if (typeof socket.destroy === 'function') socket.destroy();
      resolve(out);
    };

    const socket = connect(socketPath);
    if (typeof socket.setTimeout === 'function') socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`);
    });

    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      try {
        const parsed = JSON.parse(buf.slice(0, nl));
        if (parsed && parsed.offline) {
          finish({ ok: false, status: 503, error: 'Freefall.app session is not connected' });
        } else if (parsed && parsed.error) {
          finish({ ok: false, status: 400, error: String(parsed.error) });
        } else {
          finish({ ok: true, value: parsed ? parsed.value : null });
        }
      } catch (_) {
        finish({ ok: false, status: 502, error: 'Invalid response from Freefall Brain' });
      }
    });

    socket.once('timeout', () => finish({ ok: false, status: 504, error: 'Freefall Brain timed out' }));
    socket.once('error', () => finish({ ok: false, status: 503, error: 'Freefall Brain is offline (open Freefall.app)' }));
    socket.once('end', () => finish({ ok: false, status: 502, error: 'Freefall Brain closed the connection' }));
  });
}

/**
 * Validates a remote Freefall task submission payload.
 * @param {any} input
 * @param {{ defaultProvider?: string | null, defaultDecider?: string | null }} defaults
 */
function validateRunPayload(input, defaults) {
  const o = input && typeof input === 'object' ? input : {};
  const text = typeof o.text === 'string' ? o.text.trim() : '';
  if (!text) return { ok: false, status: 400, error: 'task text is required' };
  if (text.length > MAX_TASK_TEXT) return { ok: false, status: 400, error: `task text exceeds ${MAX_TASK_TEXT} characters` };

  const mode = o.mode == null ? 'dry-run' : String(o.mode).trim();
  if (!VALID_MODES.has(mode)) {
    return { ok: false, status: 400, error: `mode must be one of: ${Array.from(VALID_MODES).join(', ')}` };
  }

  const provider = typeof o.provider === 'string' && o.provider.trim() ? o.provider.trim() : defaults.defaultProvider;
  const decider = typeof o.decider === 'string' && o.decider.trim() ? o.decider.trim() : defaults.defaultDecider;
  return {
    ok: true,
    value: {
      op: 'run_task',
      text,
      mode,
      ...(provider ? { provider } : {}),
      ...(decider ? { decider } : {}),
    },
  };
}

/**
 * Builds the /api/freefall/* HTTP router.
 * @param {{ isAdmin: (req: any) => boolean, socketPath?: string, defaultProvider?: string | null, defaultDecider?: string | null, call?: Function }} opts
 */
function createFreefallBridge(opts = {}) {
  const socketPath = opts.socketPath || defaultSocketPath();
  const isAdmin = opts.isAdmin || (() => false);
  const cfg = readFreefallConfig();
  const defaultProvider = opts.defaultProvider !== undefined ? opts.defaultProvider : cfg.provider;
  const defaultDecider = opts.defaultDecider !== undefined ? opts.defaultDecider : cfg.decider;
  const call = opts.call || ((payload) => callControl(socketPath, payload));

  function handle(req, res, { sendJson, readJsonBody }) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (!p.startsWith('/api/freefall')) return false;

    const reply = (out) => sendJson(res, out.ok ? 200 : out.status || 400, out);

    if (p === '/api/freefall/status' && req.method === 'GET') {
      if (!isAdmin(req)) {
        sendJson(res, 200, { ok: true, admin: false, online: false, tasks: [] });
        return true;
      }
      Promise.resolve(call({ op: 'tasks' }))
        .then((out) => sendJson(res, 200, {
          ok: true,
          admin: true,
          online: !!out.ok,
          tasks: out.ok && Array.isArray(out.value) ? out.value : [],
          ...(out.ok ? {} : { error: out.error }),
        }))
        .catch((err) => sendJson(res, 200, { ok: true, admin: true, online: false, tasks: [], error: err.message }));
      return true;
    }

    if (!isAdmin(req)) {
      sendJson(res, 403, { ok: false, error: 'admin access required for Freefall control' });
      return true;
    }

    if (req.method === 'POST' && !isSameSiteJson(req)) {
      sendJson(res, 403, { ok: false, error: 'send same-origin JSON' });
      return true;
    }

    if (p === '/api/freefall/observe' && req.method === 'POST') {
      Promise.resolve(call({ op: 'observe' }))
        .then((out) => {
          if (!out.ok) return reply(out);
          const v = out.value && typeof out.value === 'object' ? out.value : {};
          const { jpeg, ...rest } = v;
          return sendJson(res, 200, {
            ok: true,
            ...rest,
            jpegDataUrl: jpeg ? `data:image/jpeg;base64,${jpeg}` : null,
          });
        })
        .catch((err) => sendJson(res, 500, { ok: false, error: err.message || 'observe failed' }));
      return true;
    }

    if (p === '/api/freefall/run' && req.method === 'POST') {
      readJsonBody(req, MAX_BODY)
        .then((b) => {
          const parsed = validateRunPayload(b, { defaultProvider, defaultDecider });
          if (!parsed.ok) return reply(parsed);
          return Promise.resolve(call(parsed.value)).then((out) => {
            if (!out.ok) return reply(out);
            const v = out.value && typeof out.value === 'object' ? out.value : {};
            return sendJson(res, 200, {
              ok: true,
              ...v,
              mode: parsed.value.mode,
              ...(parsed.value.provider ? { provider: parsed.value.provider } : {}),
            });
          });
        })
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message || 'bad request' }));
      return true;
    }

    if (p === '/api/freefall/task' && req.method === 'GET') {
      const idNum = Number(url.searchParams.get('id'));
      if (!Number.isSafeInteger(idNum) || idNum <= 0) {
        sendJson(res, 400, { ok: false, error: 'valid positive integer id is required' });
        return true;
      }
      Promise.resolve(call({ op: 'task_status', id: idNum }))
        .then((out) => (out.ok ? sendJson(res, 200, { ok: true, task: out.value }) : reply(out)))
        .catch((err) => sendJson(res, 500, { ok: false, error: err.message || 'task lookup failed' }));
      return true;
    }

    if (p === '/api/freefall/stop' && req.method === 'POST') {
      Promise.resolve(call({ op: 'stop' }))
        .then((out) => (out.ok ? sendJson(res, 200, { ok: true, stopped: out.value }) : reply(out)))
        .catch((err) => sendJson(res, 500, { ok: false, error: err.message || 'stop failed' }));
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'not found' });
    return true;
  }

  return { handle };
}

module.exports = {
  createFreefallBridge,
  callControl,
  readFreefallConfig,
  defaultSocketPath,
  validateRunPayload,
};
