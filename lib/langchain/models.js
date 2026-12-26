'use strict';
// lib/langchain/models.js - shared local-first LangChain.js model factories.
//
// Keeps maxRetries: 0 so CPU-only teammate boxes never stall in retry storms,
// and never turns on remote tracing (LangSmith stays parked until Phase 4+).

const { ChatOllama, OllamaEmbeddings } = require('@langchain/ollama');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 11434;
const DEFAULT_MODEL = 'gemma3:4b';

/**
 * Feature flag: opt in to LangChain-backed askers per env or caller option.
 * Defaults to false so rollback is instant while migrating call sites.
 */
function useLangChain(override) {
  if (typeof override === 'boolean') return override;
  return process.env.USE_LANGCHAIN === 'true';
}

/**
 * Feature flag: opt in to LangGraph.js routing/workflows per env or option.
 * Defaults to false so rollback is instant.
 */
function useLangGraph(override) {
  if (typeof override === 'boolean') return override;
  return process.env.USE_LANGGRAPH === 'true';
}

/**
 * Create a local ChatOllama instance with safe defaults.
 * @param {object} [opts]
 * @param {string} [opts.host='127.0.0.1']
 * @param {number} [opts.port=11434]
 * @param {string} [opts.model='gemma3:4b']
 * @param {number} [opts.temperature=0]
 * @param {number} [opts.numPredict]
 * @param {string|object} [opts.format]
 * @param {string|number} [opts.keepAlive]
 */
function createChatOllama({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  model = DEFAULT_MODEL,
  temperature = 0,
  numPredict,
  format,
  keepAlive,
} = {}) {
  const cfg = {
    baseUrl: `http://${host}:${port}`,
    model,
    temperature,
    maxRetries: 0,
  };
  if (Number.isFinite(numPredict) && numPredict > 0) cfg.numPredict = numPredict;
  if (format !== undefined) cfg.format = format;
  if (keepAlive !== undefined) cfg.keepAlive = keepAlive;
  return new ChatOllama(cfg);
}

/**
 * Create a local OllamaEmbeddings instance with safe defaults.
 * @param {object} [opts]
 * @param {string} [opts.host='127.0.0.1']
 * @param {number} [opts.port=11434]
 * @param {string} [opts.model='nomic-embed-text']
 */
function createOllamaEmbeddings({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  model = 'nomic-embed-text',
} = {}) {
  return new OllamaEmbeddings({
    baseUrl: `http://${host}:${port}`,
    model,
    maxRetries: 0,
  });
}

module.exports = {
  createChatOllama,
  createOllamaEmbeddings,
  useLangChain,
  useLangGraph,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_MODEL,
};
