'use strict';
// lib/langchain/model-router.js - capability-aware local multi-model fallback router.
//
// Selects an ordered fallback chain of local Ollama models per task capability
// (code/diff, fast structured output, tool-calling, deep review) so transient
// model stalls degrade cleanly to the next installed local model before failing.

const { createChatOllama, DEFAULT_HOST, DEFAULT_PORT } = require('./models');

const DEFAULT_CHAINS = {
  fast: ['gemma3:4b', 'qwen3.5:4b', 'qwen2.5-coder:3b'],
  code: ['qwen2.5-coder:3b', 'qwen3.5:4b', 'gemma4:12b', 'gemma3:4b'],
  tools: ['qwen3.5:4b', 'gemma4:12b', 'qwen2.5-coder:3b'],
  review: ['gemma4:12b', 'qwen3.5:4b', 'qwen2.5-coder:3b', 'gemma3:4b'],
};

/**
 * Return the ordered model candidate list for a task type, filtered to
 * `availableModels` when supplied.
 */
function selectModelChain(taskType = 'fast', { availableModels = null, customChains = null } = {}) {
  const chains = customChains || DEFAULT_CHAINS;
  const base = Array.isArray(chains[taskType]) ? chains[taskType] : DEFAULT_CHAINS.fast;
  if (!Array.isArray(availableModels) || !availableModels.length) {
    return [...base];
  }
  const avail = new Set(availableModels.map((m) => String(m || '').trim()));
  const filtered = base.filter((m) => avail.has(m));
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
  modelFactory = null,
  fn,
}) {
  if (typeof fn !== 'function') throw new Error('fn is required');
  const candidates = selectModelChain(taskType, { availableModels, customChains });
  const attempts = [];
  let lastErr = null;

  for (const model of candidates) {
    const started = Date.now();
    try {
      const llm = modelFactory
        ? modelFactory(model)
        : createChatOllama({ host, port, model, temperature, numPredict });
      const result = await fn(model, llm);
      attempts.push({ model, ok: true, ms: Date.now() - started });
      return { result, model, attempts };
    } catch (err) {
      lastErr = err;
      attempts.push({
        model,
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
  DEFAULT_CHAINS,
  selectModelChain,
  invokeWithModelFallback,
};
