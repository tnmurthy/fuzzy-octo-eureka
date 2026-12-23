'use strict';
// lib/langchain/persona-chat.js - LangChain.js persona chat chain for /api/agent/chat.
//
// Uses ChatPromptTemplate variables ({system}, {user}) so braces inside README
// excerpts, code snippets, or user messages can never trigger template errors.

const { ChatPromptTemplate } = require('@langchain/core/prompts');
const { StringOutputParser } = require('@langchain/core/output_parsers');
const { createChatOllama, DEFAULT_HOST, DEFAULT_PORT, DEFAULT_MODEL } = require('./models');
const { createAiLedgerCallback } = require('./ai-ledger-callback');

const PERSONA_PROMPT = ChatPromptTemplate.fromMessages([
  ['system', '{system}'],
  ['human', '{user}'],
]);

/**
 * Run a single persona chat turn through LangChain.js + ChatOllama.
 * @param {object} opts
 * @param {string} [opts.host='127.0.0.1']
 * @param {number} [opts.port=11434]
 * @param {string} [opts.model='gemma3:4b']
 * @param {number} [opts.temperature=0.3]
 * @param {number} [opts.numPredict=400]
 * @param {number} [opts.timeoutMs=45000]
 * @param {string} opts.systemPrompt
 * @param {string} opts.userMessage
 * @param {(entry: object) => void} [opts.record]
 * @param {object|null} [opts.llm]  Optional mock/injected model for tests.
 * @returns {Promise<string>}
 */
async function runPersonaChat({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  model = DEFAULT_MODEL,
  temperature = 0.3,
  numPredict = 400,
  timeoutMs = 45000,
  systemPrompt,
  userMessage,
  record = () => {},
  llm = null,
}) {
  const chatModel = llm || createChatOllama({ host, port, model, temperature, numPredict });
  const chain = PERSONA_PROMPT.pipe(chatModel).pipe(new StringOutputParser());
  const callbacks = [createAiLedgerCallback({ record, provider: 'ollama', model, purpose: 'persona' })];
  const reply = await chain.invoke(
    { system: String(systemPrompt || ''), user: String(userMessage || '') },
    { callbacks, signal: AbortSignal.timeout(timeoutMs) }
  );
  return String(reply || '').trim() || 'No response from model.';
}

module.exports = { runPersonaChat, PERSONA_PROMPT };
