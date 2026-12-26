'use strict';
// lib/langchain/ai-ledger-callback.js - LangChain callback handler that emits
// records matching team-store/ai-ledger.js (logs/ai-calls.jsonl).
//
// Reads token counts from LangChain's message.usage_metadata (ChatOllama v1.x
// populates usage_metadata rather than llmOutput/generationInfo). Logging is
// strictly best-effort and must never break model inference.

const { BaseCallbackHandler } = require('@langchain/core/callbacks/base');

function extractUsage(output) {
  const gen = output && Array.isArray(output.generations) ? output.generations[0]?.[0] : null;
  const meta = gen && gen.message ? gen.message.usage_metadata : null;
  const input_tokens = Number(meta && meta.input_tokens) || 0;
  const output_tokens = Number(meta && meta.output_tokens) || 0;
  return { input_tokens, output_tokens };
}

/**
 * Create a BaseCallbackHandler that reports each LLM call to `record`.
 * @param {object} opts
 * @param {(entry: object) => void} [opts.record]
 * @param {string} [opts.provider='ollama']
 * @param {string} opts.model
 * @param {string} opts.purpose
 * @param {string} [opts.traceId]
 * @param {() => number} [opts.now=Date.now]
 */
function createAiLedgerCallback({
  record = () => {},
  provider = 'ollama',
  model,
  purpose,
  traceId,
  now = Date.now,
}) {
  const starts = new Map();

  function emit(runId, ok, usage = null) {
    const started = runId && starts.has(runId) ? starts.get(runId) : now();
    if (runId) starts.delete(runId);
    const entry = {
      provider,
      model,
      purpose,
      ...(traceId ? { trace_id: traceId } : {}),
      ok: Boolean(ok),
      ms: Math.max(0, now() - started),
    };
    if (usage) {
      entry.input_tokens = usage.input_tokens;
      entry.output_tokens = usage.output_tokens;
    }
    try {
      record(entry);
    } catch (_) {
      /* ledger must never break inference */
    }
  }

  return BaseCallbackHandler.fromMethods({
    handleLLMStart(_llm, _prompts, runId) {
      if (runId) starts.set(runId, now());
    },
    handleChatModelStart(_llm, _messages, runId) {
      if (runId) starts.set(runId, now());
    },
    handleLLMEnd(output, runId) {
      emit(runId, true, extractUsage(output));
    },
    handleLLMError(_err, runId) {
      emit(runId, false, null);
    },
  });
}

module.exports = { createAiLedgerCallback, extractUsage };
