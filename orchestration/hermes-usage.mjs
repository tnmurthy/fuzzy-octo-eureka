#!/usr/bin/env node
// Records one dispatched hermes (local Ollama) run in the AI call ledger with
// cost_usd: 0 and prints its result text for the run log.
//
//   node hermes-usage.mjs <hermes-json-file> <ledger-file> <run-id> [trace-id] [model]
//
// Keeps provider='ollama' so paidCallsToday ignores local runs while /api/costs
// still tracks local dispatch volume and trace_id parity with eval-gate.js.
// Never throws - a ledger problem must not change the run's outcome.
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

const [file, ledger, runId, traceIdArg, modelArg] = process.argv.slice(2)
const traceId = traceIdArg || process.env.AGENT_TRACE_ID || ''
const model = modelArg || process.env.HERMES_MODEL || 'gemma4:12b'

let raw = ''
try { raw = readFileSync(file, 'utf8') } catch { /* hermes wrote nothing */ }

let reply = null
try { reply = JSON.parse(raw) } catch { /* not JSON */ }

const n = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0)
const tokens = (reply && reply.tokens) || {}
const inputTokens = n(tokens.input ?? tokens.prompt_tokens)
const outputTokens = n(tokens.output ?? tokens.completion_tokens) || (inputTokens ? 0 : n(tokens.total ?? tokens.total_tokens))

const entry = {
  id: randomUUID(),
  at: new Date().toISOString(),
  provider: 'ollama',
  model,
  purpose: 'dispatch',
  ok: Boolean(reply) && reply.is_error === false,
  input_tokens: inputTokens,
  output_tokens: outputTokens,
  ms: reply ? n(reply.duration_ms) : null,
  cost_usd: 0,
  run_id: runId,
  ...(traceId ? { trace_id: traceId } : {}),
}

try {
  if (ledger && reply) {
    mkdirSync(dirname(ledger), { recursive: true })
    appendFileSync(ledger, JSON.stringify(entry) + '\n')
  }
} catch (err) {
  console.error(`hermes-usage: ledger write failed: ${err.message}`)
}

if (reply) console.log(reply.result || '(no answer)')
else console.log('(no result: the run ended early)')
