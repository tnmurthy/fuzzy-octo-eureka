#!/usr/bin/env node
// stream-log.js - turns `claude -p --output-format stream-json` into a run log
// you can watch while the agent works (tail -f <run-id>.log).
//
//   claude -p ... --output-format stream-json --verbose | node stream-log.js <result.json>
//
// One line per step: what the agent said, which tool it used on what, and
// tool errors. The final `result` event is written to <result.json> - the
// same object `--output-format json` prints - so claude-usage.mjs can record
// tokens and cost from it unchanged. Tool inputs are summarised (path,
// command, pattern), never dumped: a Write's file content stays out of the log.

const fs = require('fs');
const crypto = require('crypto');
const { createLoopGuard } = require('./loop-guard');
const { createBudgetGuard } = require('./budget-guard');

const MAX_TEXT = 300;
const MAX_ARG = 160;
const HERMES_SESSION_LINE_RE = /^Session:\s*(local-[0-9a-f]{16,128})\s*$/;

function extractSessionIdFromLine(line) {
  const m = String(line || '').trim().match(HERMES_SESSION_LINE_RE);
  return m ? m[1] : null;
}

const clip = (s, n) => {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

function toolArg(input = {}) {
  return input.file_path || input.path || input.command || input.pattern || input.url || input.description || '';
}

function toolSummary(name, input = {}) {
  const arg = toolArg(input);
  return arg ? `${name} ${clip(arg, MAX_ARG)}` : name;
}

function extractErrorText(content) {
  if (Array.isArray(content)) return content.map((c) => c.text || '').join(' ');
  return typeof content === 'string' ? content : JSON.stringify(content);
}

function stamp(now) {
  return now.toTimeString().slice(0, 8);
}

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'Write', 'Edit', 'MultiEdit', 'patch', 'str_replace']);

/**
 * Signature input for loop detection. For edit/write tools, append a short
 * SHA-256 fingerprint of the content/edit payload so distinct edits to the same
 * file don't falsely look like an identical oscillation loop (file contents are
 * never logged).
 */
function toolLoopInput(name, input = {}) {
  const arg = clip(toolArg(input), MAX_ARG);
  if (!EDIT_TOOLS.has(name) || !input || typeof input !== 'object') return arg;
  const payload = input.content ?? input.new_string ?? input.new_str ?? input.edits ?? input.patch ?? input.replacement;
  if (payload == null) return arg;
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 8);
  return `${arg}#${hash}`;
}

/**
 * Tracks tool_use -> tool_result pairs across Claude and Hermes stream-json
 * events and trips when an agent enters a repeated failure or oscillation loop.
 */
function createStreamLoopTracker({ maxRepeatedFailures = 3, maxOscillations = 4, runId = 'stream' } = {}) {
  const guard = createLoopGuard({ maxRepeatedFailures, maxOscillations });
  const pending = new Map();
  let lastTool = null;

  function pushTool(id, name, input) {
    if (!name) return;
    const entry = { name, arg: toolLoopInput(name, input) };
    if (id) pending.set(id, entry);
    lastTool = entry;
  }

  function recordResult(toolUseId, isError, rawError, now) {
    const entry = (toolUseId && pending.get(toolUseId)) || lastTool;
    if (toolUseId) pending.delete(toolUseId);
    if (!entry) return null;
    const res = guard.recordAction({
      runId,
      tool: entry.name,
      input: entry.arg,
      exitCode: isError ? 1 : 0,
      error: isError ? clip(rawError, MAX_TEXT) : null,
    });
    if (!res.tripped) return null;
    return {
      tripped: true,
      reason: res.reason,
      line: `${stamp(now)} 🛑 Loop guard tripped: ${res.reason}`,
    };
  }

  function observe(event, now = new Date()) {
    if (!event || typeof event !== 'object') return { tripped: false };
    if (event.type === 'tool_use') {
      pushTool(event.id, event.name, event.input || {});
      return { tripped: false };
    }
    if (event.type === 'tool_result') {
      const hit = recordResult(event.tool_use_id, Boolean(event.is_error), extractErrorText(event.output), now);
      return hit || { tripped: false };
    }
    if (event.type === 'assistant' && event.message && Array.isArray(event.message.content)) {
      for (const part of event.message.content) {
        if (part.type === 'tool_use') pushTool(part.id, part.name, part.input || {});
      }
      return { tripped: false };
    }
    if (event.type === 'user' && event.message && Array.isArray(event.message.content)) {
      for (const part of event.message.content) {
        if (part.type === 'tool_result') {
          const hit = recordResult(part.tool_use_id, Boolean(part.is_error), extractErrorText(part.content), now);
          if (hit) return hit;
        }
      }
    }
    return { tripped: false };
  }

  return { observe };
}

/**
 * One stream-json event -> zero or more log lines, plus the result event
 * when this is the last one.
 * @returns {{ lines: string[], result?: object }}
 */
function formatEvent(event, now = new Date(), agent = 'claude') {
  const t = stamp(now);
  if (!event || typeof event !== 'object') return { lines: [] };

  // Hermes (`hermes chat --format stream-json`): flat events, the session id
  // arrives with the result. Normalised so the rest of the stack (follow-ups,
  // questions, the result line) reads it like claude's.
  if (agent === 'hermes') {
    if (event.type === 'system' && event.subtype === 'init') return { lines: [`${t} == hermes started${event.model ? ` (model ${event.model})` : ''}`] };
    if (event.type === 'tool_use') return { lines: [`${t} 🔧 ${toolSummary(event.name, event.input || {})}`] };
    if (event.type === 'tool_result' && event.is_error) return { lines: [`${t}    ↳ error: ${clip(extractErrorText(event.output), MAX_TEXT)}`] };
    if (event.type === 'text' && String(event.text || '').trim()) return { lines: [`${t} 💬 ${clip(event.text, MAX_TEXT)}`] };
    if (event.type === 'result') {
      const ok = Number(event.exit_code || 0) === 0;
      const tok = event.tokens && event.tokens.total ? ` · ${event.tokens.total} tokens (local)` : '';
      return {
        lines: [`${t} == hermes finished: ${ok ? 'success' : 'error'}${tok}`],
        result: { type: 'result', agent: 'hermes', session_id: event.session_id || null, result: event.text || '', is_error: !ok, duration_ms: event.duration_ms, tokens: event.tokens || null },
      };
    }
    return { lines: [] };
  }

  if (event.type === 'system' && event.subtype === 'init') {
    return { lines: [`${t} == claude started (model ${event.model || '?'})`] };
  }

  if (event.type === 'assistant' && event.message && Array.isArray(event.message.content)) {
    const lines = [];
    for (const part of event.message.content) {
      if (part.type === 'text' && part.text && part.text.trim()) lines.push(`${t} 💬 ${clip(part.text, MAX_TEXT)}`);
      if (part.type === 'tool_use') lines.push(`${t} 🔧 ${toolSummary(part.name, part.input)}`);
    }
    return { lines };
  }

  if (event.type === 'user' && event.message && Array.isArray(event.message.content)) {
    const lines = [];
    for (const part of event.message.content) {
      if (part.type === 'tool_result' && part.is_error) {
        lines.push(`${t}    ↳ error: ${clip(extractErrorText(part.content), MAX_TEXT)}`);
      }
    }
    return { lines };
  }

  if (event.type === 'result') {
    const cost = Number.isFinite(event.total_cost_usd) ? ` · $${event.total_cost_usd.toFixed(4)}` : '';
    const turns = event.num_turns ? ` · ${event.num_turns} turns` : '';
    return { lines: [`${t} == claude finished: ${event.subtype || (event.is_error ? 'error' : 'success')}${turns}${cost}`], result: event };
  }

  return { lines: [] };
}

/**
 * Hermes streams its answer a few tokens per `text` event. Join consecutive
 * text events into one line, flushed by the next non-text event (or the end).
 * Returns { push(event) -> events to format now, flush() -> events }.
 */
function textJoiner() {
  let pending = '';
  const take = () => {
    const t = pending;
    pending = '';
    return t.trim() ? [{ type: 'text', text: t }] : [];
  };
  return {
    push(event) {
      if (event && event.type === 'text') { pending += String(event.text || ''); return []; }
      return [...take(), event];
    },
    flush: take,
  };
}

module.exports = { formatEvent, toolSummary, textJoiner, createStreamLoopTracker, extractSessionIdFromLine };

if (require.main === module) {
  const resultFile = process.argv[2];
  const agent = process.argv[3] === 'hermes' ? 'hermes' : 'claude';
  const abortOnLoop = process.env.LOOP_GUARD_ABORT === '1' || process.argv.includes('--abort-on-loop');
  const tracker = createStreamLoopTracker({ runId: process.env.AGENT_RUN_ID || resultFile || 'stream' });
  const budgetGuard = createBudgetGuard({
    maxTokens: Number(process.env.AGENT_MAX_TOKENS) || 0,
    maxCostUsd: Number(process.env.AGENT_MAX_COST_USD) || 0,
    softBudgetSeconds: Number(process.env.AGENT_SOFT_BUDGET_SECONDS || process.env.SOFT_BUDGET_SECONDS) || 0,
    hardSoftBudget: process.env.AGENT_HARD_SOFT_BUDGET === '1',
  });
  let buffer = '';
  let result = null;
  let partialSession = null;
  let loopTripped = null;
  let budgetTripped = null;
  const joiner = agent === 'hermes' ? textJoiner() : null;
  const writeResult = (obj) => {
    if (!resultFile || !obj) return;
    try { fs.writeFileSync(resultFile, JSON.stringify(obj)); } catch (err) { console.error(`stream-log: cannot write ${resultFile}: ${err.message}`); }
  };
  const savePartialSession = (sessionId) => {
    if (!resultFile || result || !sessionId) return;
    partialSession = { session_id: sessionId, agent, partial: true };
    writeResult(partialSession);
  };
  const emit = (event) => {
    const now = new Date();
    const out = formatEvent(event, now, agent);
    for (const l of out.lines) console.log(l);
    if (out.result) result = out.result;
    const budget = budgetGuard.observeEvent(event, agent);
    if (budget.softExceeded && budget.reason) {
      console.log(`${stamp(now)} ⏱ Budget warning: ${budget.reason}`);
    }
    if (budget.hardExceeded && !budgetTripped) {
      budgetTripped = budget;
      console.log(`${stamp(now)} 🛑 Budget guard tripped: ${budget.reason}`);
      writeResult({
        ...(result || partialSession || {}),
        agent,
        is_error: true,
        budget_tripped: true,
        budget_reason: budget.reason,
        budget_usage: budget.usage,
      });
      process.exit(43);
    }
    const loop = tracker.observe(event, now);
    if (loop.tripped && !loopTripped) {
      loopTripped = loop;
      console.log(loop.line);
      if (abortOnLoop) {
        writeResult({ ...(result || partialSession || {}), agent, is_error: true, loop_tripped: true, loop_reason: loop.reason });
        process.exit(42);
      }
    }
  };
  const handle = (line) => {
    if (!line.trim()) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch (_) {
      // Real Hermes prints "Session: local-<hex>" as plain text at start,
      // before its first tool call. Persist it immediately so interrupted
      // runs can still be resumed via followup.js.
      const hSession = extractSessionIdFromLine(line);
      if (hSession && !partialSession) savePartialSession(hSession);
      console.log(line); // not stream-json: a login error, a crash - keep it visible
      return;
    }
    // Save the session id as soon as claude (or hermes) reports it, so a run
    // stopped from the Agents page (no result event) can still be followed up.
    if (event && event.type === 'system' && event.subtype === 'init' && event.session_id) {
      savePartialSession(event.session_id);
    }
    for (const e of joiner ? joiner.push(event) : [event]) emit(e);
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  });
  process.stdin.on('end', () => {
    handle(buffer);
    if (joiner) for (const e of joiner.flush()) emit(e);
    if (result) {
      writeResult(loopTripped ? { ...result, loop_tripped: true, loop_reason: loopTripped.reason } : result);
    }
  });
}
