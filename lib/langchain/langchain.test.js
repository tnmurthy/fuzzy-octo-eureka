'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createChatOllama, useLangChain, useLangGraph, DEFAULT_MODEL } = require('./models');
const { createAiLedgerCallback, extractUsage } = require('./ai-ledger-callback');

test('useLangChain honors explicit override and USE_LANGCHAIN env flag', () => {
  const prev = process.env.USE_LANGCHAIN;
  try {
    delete process.env.USE_LANGCHAIN;
    assert.equal(useLangChain(), false);
    assert.equal(useLangChain(true), true);
    assert.equal(useLangChain(false), false);
    process.env.USE_LANGCHAIN = 'true';
    assert.equal(useLangChain(), true);
    assert.equal(useLangChain(false), false);
  } finally {
    if (prev === undefined) delete process.env.USE_LANGCHAIN;
    else process.env.USE_LANGCHAIN = prev;
  }
});

test('useLangGraph honors explicit override and USE_LANGGRAPH env flag', () => {
  const prev = process.env.USE_LANGGRAPH;
  try {
    delete process.env.USE_LANGGRAPH;
    assert.equal(useLangGraph(), false);
    assert.equal(useLangGraph(true), true);
    assert.equal(useLangGraph(false), false);
    process.env.USE_LANGGRAPH = 'true';
    assert.equal(useLangGraph(), true);
    assert.equal(useLangGraph(false), false);
  } finally {
    if (prev === undefined) delete process.env.USE_LANGGRAPH;
    else process.env.USE_LANGGRAPH = prev;
  }
});

test('createChatOllama sets safe local defaults and disables retries', () => {
  const llm = createChatOllama({ host: '127.0.0.1', port: 11434, model: 'gemma3:4b' });
  assert.equal(llm.model, DEFAULT_MODEL);
  assert.equal(llm.baseUrl, 'http://127.0.0.1:11434');
  assert.equal(llm.caller.maxRetries, 0);
  assert.equal(llm.temperature, 0);
});

test('extractUsage reads ChatOllama usage_metadata safely', () => {
  assert.deepEqual(extractUsage(null), { input_tokens: 0, output_tokens: 0 });
  assert.deepEqual(
    extractUsage({
      generations: [[{ message: { usage_metadata: { input_tokens: 30, output_tokens: 12 } } }]],
    }),
    { input_tokens: 30, output_tokens: 12 }
  );
});

test('ai ledger callback records success tokens, errors, and never throws', () => {
  const calls = [];
  let t = 1000;
  const cb = createAiLedgerCallback({
    record: (entry) => calls.push(entry),
    provider: 'ollama',
    model: 'gemma3:4b',
    purpose: 'classify',
    traceId: 'trace-xyz',
    now: () => t,
  });

  cb.handleChatModelStart({}, [], 'run-1');
  t = 1270;
  cb.handleLLMEnd(
    { generations: [[{ message: { usage_metadata: { input_tokens: 42, output_tokens: 7 } } }]] },
    'run-1'
  );

  cb.handleLLMStart({}, [], 'run-2');
  t = 1520;
  cb.handleLLMError(new Error('timeout'), 'run-2');

  assert.deepEqual(calls, [
    {
      provider: 'ollama',
      model: 'gemma3:4b',
      purpose: 'classify',
      trace_id: 'trace-xyz',
      ok: true,
      ms: 270,
      input_tokens: 42,
      output_tokens: 7,
    },
    {
      provider: 'ollama',
      model: 'gemma3:4b',
      purpose: 'classify',
      trace_id: 'trace-xyz',
      ok: false,
      ms: 250,
    },
  ]);

  const throwing = createAiLedgerCallback({
    record: () => {
      throw new Error('disk full');
    },
    model: 'gemma3:4b',
    purpose: 'classify',
  });
  assert.doesNotThrow(() => throwing.handleLLMEnd({}, 'run-3'));
});
