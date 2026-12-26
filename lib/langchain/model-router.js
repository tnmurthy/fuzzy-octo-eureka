'use strict';
// lib/langchain/model-router.js - local Ollama fallback & residency router.
//
// NOTE: Distinct from `orchestration/model-router.js`, which classifies task
// difficulty and selects the agent tier (hermes / claude / mantis / auto).
// This module selects WHICH local Ollama model handles an in-process LangChain
// call while avoiding unified-RAM thrashing on the 36GB M5 Max.
//
// Resident policy: pin 2 LLM roles (primary + fast) plus the embedding model;
// secondary models stay as explicit cold fallbacks (keepAlive: '0') so a
// fallback call unloads immediately instead of evicting the pinned models.

const { createChatOllama, DEFAULT_HOST, DEFAULT_PORT } = require('./models');

const RESIDENT_ROLES = {
  primary: process.env.OLLAMA_PRIMARY_MODEL || 'gemma4:12b',
  fast: process.env.OLLAMA_FAST_MODEL || 'gemma3:4b',
  embed: process.env.EMBED_MODEL || 'nomic-embed-text',
};

const RESIDENT_SET = new Set(Object.values(RESIDENT_ROLES));
const RESIDENT_KEEP_ALIVE = process.env.OLLAMA_RESIDENT_KEEP_ALIVE || '30m';

const DEFAULT_CHAINS = {
  fast: [RESIDENT_ROLES.fast, RESIDENT_ROLES.primary, 'qwen3.5:4b', 'qwen2.5-coder:3b'],
  code: [RESIDENT_ROLES.primary, 'qwen2.5-coder:3b', 'qwen3.5:4b', RESIDENT_ROLES.fast],
  tools: [RESIDENT_ROLES.primary, RESIDENT_ROLES.fast, 'qwen3.5:4b', 'qwen2.5-coder:3b'],
  review: [RESIDENT_ROLES.primary, RESIDENT_ROLES.fast, 'qwen3.5:4b', 'qwen2.5-coder:3b'],
};

/**
 * Return the Ollama keep_alive setting for a model so pinned resident roles
 * stay warm while cold fallback models release unified RAM immediately.
 */
function keepAliveForModel(model, { residentSet = RESIDENT_SET } = {}) {
  return residentSet.has(String(model || '').trim()) ? RESIDENT_KEEP_ALIVE : '0';
}

/**
 * Return the ordered model candidate list for a task type, filtered to
 * `availableModels` when supplied.
 */
function selectModelChain(taskType = 'fast', { availableModels = null, customChains = null } = {}) {
  const chains = customChains || DEFAULT_CHAINS;
  const base = Array.isArray(chains[taskType]) ? chains[taskType] : DEFAULT_CHAINS.fast;
  if (!Array.isArray(availableModels) || !availableModels.length) {
    return [...new Set(base)];
  }
  const avail = new Set(availableModels.map((m) => String(m || '').trim()));
  const filtered = [...new Set(base)].filter((m) => avail.has(m));
  return filtered.length ? filtered : [...avail].slice(0, 3);
}

/**
 * Run `fn(modelName, chatModel)` across the fallback chain until one succeeds.
 * Never swallows the final error; attaches `attempts` for observability.
 */
async function invokeWithModelFallback({
  taskType = 'fast',
  availableModels = null,
  customChains = null,
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  temperature = 0,
  numPredict,
  pinResident = true,
  modelFactory = null,
  fn,
}) {
  if (typeof fn !== 'function') throw new Error('fn is required');
  const candidates = selectModelChain(taskType, { availableModels, customChains });
  const attempts = [];
  let lastErr = null;

  for (const model of candidates) {
    const started = Date.now();
    const keepAlive = pinResident ? keepAliveForModel(model) : undefined;
    try {
      const llm = modelFactory
        ? modelFactory(model, { keepAlive })
        : createChatOllama({ host, port, model, temperature, numPredict, keepAlive });
      const result = await fn(model, llm);
      attempts.push({ model, keepAlive, ok: true, ms: Date.now() - started });
      return { result, model, attempts };
    } catch (err) {
      lastErr = err;
      attempts.push({
        model,
        keepAlive,
        ok: false,
        ms: Date.now() - started,
        error: String((err && err.message) || err),
      });
    }
  }

  const out = new Error(
    `All local models failed for taskType="${taskType}": ${attempts.map((a) => `${a.model}(${a.error})`).join('; ')}`
  );
  out.cause = lastErr;
  out.attempts = attempts;
  throw out;
}

module.exports = {
  RESIDENT_ROLES,
  DEFAULT_CHAINS,
  keepAliveForModel,
  selectModelChain,
  invokeWithModelFallback,
};
