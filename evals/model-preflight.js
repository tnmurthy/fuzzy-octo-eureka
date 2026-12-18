'use strict';
// model-preflight.js - is the local model actually answering?
// Ollama can wedge with /api/tags still answering (2026-11-26: gemma4:12b
// stuck "Stopping...", a 5-token request hung 60 s+), so a hermes eval would
// record environment stalls as agent failures. One tiny generation decides.

const fs = require('fs');
const path = require('path');

const CONFIG = path.join(__dirname, '..', 'orchestration', 'hermes-agent-config.yaml');

/** The model dispatched hermes runs use: HERMES_MODEL, else the config's default. */
function hermesModel(env = process.env, configFile = CONFIG) {
  if (env.HERMES_MODEL) return env.HERMES_MODEL;
  try {
    const m = fs.readFileSync(configFile, 'utf8').match(/^\s+default:\s*(\S+)/m);
    return m ? m[1] : null;
  } catch (_) {
    return null;
  }
}

/** The OpenAI-compatible base_url dispatched hermes runs use: HERMES_BASE_URL, else config base_url. */
function hermesBaseUrl(env = process.env, configFile = CONFIG) {
  if (env.HERMES_BASE_URL) return env.HERMES_BASE_URL;
  try {
    const m = fs.readFileSync(configFile, 'utf8').match(/^\s+base_url:\s*(\S+)/m);
    return m ? m[1] : null;
  } catch (_) {
    return null;
  }
}

function isOllamaBaseUrl(baseUrl) {
  if (!baseUrl) return true;
  try {
    const u = new URL(baseUrl);
    return u.port === '11434' && !/\/v1\/?$/.test(u.pathname);
  } catch (_) {
    return false;
  }
}

/**
 * @returns {Promise<{ ok: boolean, ms: number, error?: string }>}
 */
async function probeLocalModel({ model, baseUrl, host = '127.0.0.1', port = 11434, timeoutMs = 30000, fetch = globalThis.fetch } = {}) {
  const t0 = Date.now();
  if (!model) return { ok: false, ms: 0, error: 'no local model configured' };
  const useOpenAI = Boolean(baseUrl) && !isOllamaBaseUrl(baseUrl);
  const label = useOpenAI ? 'local server' : 'Ollama';
  const url = useOpenAI
    ? `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`
    : `http://${host}:${port}/api/generate`;
  const payload = useOpenAI
    ? { model, messages: [{ role: 'user', content: 'Reply with: ok' }], max_tokens: 5, stream: false }
    : { model, prompt: 'Reply with: ok', stream: false, options: { num_predict: 5 } };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, ms: Date.now() - t0, error: `${label} answered ${res.status}` };
    await res.json();
    return { ok: true, ms: Date.now() - t0 };
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      ms: Date.now() - t0,
      error: timedOut
        ? `${model} did not answer a 5-token request in ${Math.round(timeoutMs / 1000)} s (${label} is up but the model is stuck: restart ${label})`
        : `cannot reach ${label}: ${err.message}`,
    };
  }
}

module.exports = { probeLocalModel, hermesModel, hermesBaseUrl };
