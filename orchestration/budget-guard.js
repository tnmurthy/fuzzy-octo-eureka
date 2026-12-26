'use strict';
// orchestration/budget-guard.js - In-flight per-run token, cost, and duration guard.
//
// Tracks cumulative token usage, USD cost, and elapsed time while streaming
// Claude or Hermes stream-json events. Message IDs are deduplicated so partial
// streaming frames never double-count tokens. Returns soft warnings once and
// signals hard aborts (exit 43 in stream-log.js). Zero limits mean disabled.

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function createBudgetGuard({
  maxTokens = 0,
  maxCostUsd = 0,
  softBudgetSeconds = 0,
  hardSoftBudget = false,
  softRatio = 0.8,
  now = Date.now,
} = {}) {
  const startedAt = now();
  const maxTok = num(maxTokens);
  const maxCost = num(maxCostUsd);
  const softSec = num(softBudgetSeconds);
  const ratio = Number.isFinite(Number(softRatio)) && Number(softRatio) > 0 && Number(softRatio) <= 1 ? Number(softRatio) : 0.8;

  // Per-message usage snapshots for Claude assistant events (avoid double counting).
  const byMessageId = new Map();
  let extraInputTokens = 0;
  let extraOutputTokens = 0;
  let finalInputTokens = null;
  let finalOutputTokens = null;
  let costUsd = 0;
  let softWarned = false;
  let hardTripped = false;

  function totals() {
    let inputTokens = extraInputTokens;
    let outputTokens = extraOutputTokens;
    for (const u of byMessageId.values()) {
      inputTokens += u.inputTokens;
      outputTokens += u.outputTokens;
    }
    if (finalInputTokens !== null) inputTokens = Math.max(inputTokens, finalInputTokens);
    if (finalOutputTokens !== null) outputTokens = Math.max(outputTokens, finalOutputTokens);
    const elapsedS = Math.max(0, (now() - startedAt) / 1000);
    return {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      costUsd: Math.round(costUsd * 1e6) / 1e6,
      elapsedS: Math.round(elapsedS * 10) / 10,
    };
  }

  function extractClaudeUsage(usage) {
    if (!usage || typeof usage !== 'object') return null;
    return {
      inputTokens: num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens),
      outputTokens: num(usage.output_tokens),
    };
  }

  function evaluate() {
    const usage = totals();
    let softExceeded = false;
    let hardExceeded = false;
    let reason = null;

    if (maxTok > 0 && usage.totalTokens >= maxTok) {
      hardExceeded = true;
      reason = `token budget exceeded (${usage.totalTokens} >= ${maxTok} tokens)`;
    } else if (maxCost > 0 && usage.costUsd >= maxCost) {
      hardExceeded = true;
      reason = `cost budget exceeded ($${usage.costUsd.toFixed(4)} >= $${maxCost.toFixed(4)})`;
    } else if (hardSoftBudget && softSec > 0 && usage.elapsedS >= softSec) {
      hardExceeded = true;
      reason = `duration budget exceeded (${Math.round(usage.elapsedS)}s >= ${softSec}s)`;
    }

    if (!hardExceeded && !softWarned) {
      if (maxTok > 0 && usage.totalTokens >= Math.floor(maxTok * ratio)) {
        softExceeded = true;
        reason = `approaching token budget (${usage.totalTokens}/${maxTok} tokens)`;
      } else if (maxCost > 0 && usage.costUsd >= maxCost * ratio) {
        softExceeded = true;
        reason = `approaching cost budget ($${usage.costUsd.toFixed(4)}/$${maxCost.toFixed(4)})`;
      } else if (softSec > 0 && usage.elapsedS >= softSec) {
        softExceeded = true;
        reason = `elapsed ${Math.round(usage.elapsedS)}s >= soft budget ${softSec}s`;
      }
      if (softExceeded) softWarned = true;
    }

    if (hardExceeded && !hardTripped) hardTripped = true;
    else if (hardExceeded) {
      // Only emit the hard-exceeded transition once.
      return { softExceeded: false, hardExceeded: false, tripped: true, reason: null, usage };
    }

    return { softExceeded, hardExceeded, tripped: hardTripped, reason, usage };
  }

  function observeEvent(event, agent = 'claude') {
    if (!event || typeof event !== 'object') return evaluate();

    if (agent === 'hermes') {
      if (event.tokens && typeof event.tokens === 'object') {
        const inp = num(event.tokens.input ?? event.tokens.prompt_tokens);
        const out = num(event.tokens.output ?? event.tokens.completion_tokens);
        const total = num(event.tokens.total ?? event.tokens.total_tokens);
        if (event.type === 'result') {
          if (inp || out) {
            finalInputTokens = Math.max(finalInputTokens || 0, inp);
            finalOutputTokens = Math.max(finalOutputTokens || 0, out);
          } else if (total > 0) {
            finalOutputTokens = Math.max(finalOutputTokens || 0, total);
          }
        } else if (inp || out) {
          extraInputTokens += inp;
          extraOutputTokens += out;
        } else if (total > 0) {
          extraOutputTokens += total;
        }
      }
      return evaluate();
    }

    // Claude stream-json events.
    if (event.type === 'assistant' && event.message && typeof event.message === 'object') {
      const u = extractClaudeUsage(event.message.usage);
      if (u) {
        if (event.message.id) {
          const prev = byMessageId.get(event.message.id);
          byMessageId.set(event.message.id, {
            inputTokens: prev ? Math.max(prev.inputTokens, u.inputTokens) : u.inputTokens,
            outputTokens: prev ? Math.max(prev.outputTokens, u.outputTokens) : u.outputTokens,
          });
        } else {
          extraInputTokens += u.inputTokens;
          extraOutputTokens += u.outputTokens;
        }
      }
      if (Number.isFinite(Number(event.cost_usd))) {
        costUsd = Math.max(costUsd, num(event.cost_usd));
      }
    }

    if (event.type === 'result') {
      const u = extractClaudeUsage(event.usage);
      if (u) {
        finalInputTokens = u.inputTokens;
        finalOutputTokens = u.outputTokens;
      }
      if (Number.isFinite(Number(event.total_cost_usd))) {
        costUsd = Math.max(costUsd, num(event.total_cost_usd));
      }
    }

    return evaluate();
  }

  return { observeEvent, totals };
}

module.exports = { createBudgetGuard };
