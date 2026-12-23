# Rules for `lib/` (LangChain.js & LangGraph.js)

- CommonJS (`'use strict'`), Node `>=20`, zero new npm dependencies.
- Gate every model call behind `useLangChain()` / `useLangGraph()` (`lib/langchain/models.js`), keep `maxRetries: 0`, and always return a deterministic fallback (`source: 'fallback'`) when disabled or on failure.
- Inject `llm = null` for offline `node:test` tests; log every call via `createAiLedgerCallback` with `AbortSignal.timeout(timeoutMs)`.
- Apply `redactText()` (`secret-scan.js`) to inputs/outputs, `checkPromptSafety()` / `validateDispatchSafety()` (`safety-filter.js`) to task prompts, and `<<< ... >>>` untrusted-data framing in system prompts.
- Call `const messages = await PROMPT.formatMessages(vars)` then `await structured.invoke(messages, cfg)` (never `PROMPT.pipe(structured)`), avoid unescaped `{ ... }` in `ChatPromptTemplate`, and never name a LangGraph node after a state channel.
- Register every new `*.test.js` in `package.json`'s `test` script and verify with `node --test`, `npx eslint`, and `npx prettier --check`.
