// node --test orchestration/budget-guard.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBudgetGuard } = require('./budget-guard');

test('budget-guard: zero limits disable all soft/hard triggers', () => {
  const g = createBudgetGuard({ maxTokens: 0, maxCostUsd: 0, softBudgetSeconds: 0 });
  const r = g.observeEvent({
    type: 'assistant',
    message: { id: 'm1', usage: { input_tokens: 100000, output_tokens: 50000 } },
  });
  assert.equal(r.softExceeded, false);
  assert.equal(r.hardExceeded, false);
  assert.equal(r.usage.totalTokens, 150000);
});

test('budget-guard: deduplicates repeated Claude message.id frames', () => {
  const g = createBudgetGuard({ maxTokens: 1000 });
  const r1 = g.observeEvent({
    type: 'assistant',
    message: { id: 'msg-1', usage: { input_tokens: 300, output_tokens: 50 } },
  });
  assert.equal(r1.usage.totalTokens, 350);
  const r2 = g.observeEvent({
    type: 'assistant',
    message: { id: 'msg-1', usage: { input_tokens: 300, output_tokens: 120 } },
  });
  assert.equal(r2.usage.totalTokens, 420);
  assert.equal(r2.softExceeded, false);
});

test('budget-guard: emits soft warning once then hard trip on token limit', () => {
  const g = createBudgetGuard({ maxTokens: 1000, softRatio: 0.8 });
  const s1 = g.observeEvent({
    type: 'assistant',
    message: { id: 'm1', usage: { input_tokens: 700, output_tokens: 150 } },
  });
  assert.equal(s1.softExceeded, true);
  assert.equal(s1.hardExceeded, false);
  assert.match(s1.reason, /approaching token budget/);

  const s2 = g.observeEvent({
    type: 'assistant',
    message: { id: 'm2', usage: { input_tokens: 50, output_tokens: 10 } },
  });
  assert.equal(s2.softExceeded, false, 'soft warning fires only once');
  assert.equal(s2.hardExceeded, false);

  const h1 = g.observeEvent({
    type: 'assistant',
    message: { id: 'm3', usage: { input_tokens: 100, output_tokens: 20 } },
  });
  assert.equal(h1.hardExceeded, true);
  assert.match(h1.reason, /token budget exceeded/);

  const h2 = g.observeEvent({
    type: 'assistant',
    message: { id: 'm4', usage: { input_tokens: 10, output_tokens: 0 } },
  });
  assert.equal(h2.hardExceeded, false, 'hard trip transition fires once');
  assert.equal(h2.tripped, true);
});

test('budget-guard: cost limit trips on result total_cost_usd', () => {
  const g = createBudgetGuard({ maxCostUsd: 0.5 });
  const r = g.observeEvent({ type: 'result', total_cost_usd: 0.52, usage: { input_tokens: 10, output_tokens: 5 } });
  assert.equal(r.hardExceeded, true);
  assert.match(r.reason, /cost budget exceeded/);
});

test('budget-guard: softBudgetSeconds warns by default and aborts when hardSoftBudget=true', () => {
  let t = 1000;
  const warnOnly = createBudgetGuard({ softBudgetSeconds: 10, hardSoftBudget: false, now: () => t });
  t += 12000;
  const w = warnOnly.observeEvent({ type: 'text', text: 'hi' }, 'hermes');
  assert.equal(w.softExceeded, true);
  assert.equal(w.hardExceeded, false);

  t = 1000;
  const hard = createBudgetGuard({ softBudgetSeconds: 10, hardSoftBudget: true, now: () => t });
  t += 12000;
  const h = hard.observeEvent({ type: 'text', text: 'hi' }, 'hermes');
  assert.equal(h.hardExceeded, true);
  assert.match(h.reason, /duration budget exceeded/);
});

test('budget-guard: tracks hermes result tokens', () => {
  const g = createBudgetGuard({ maxTokens: 500 });
  const r = g.observeEvent({ type: 'result', exit_code: 0, tokens: { total: 650 } }, 'hermes');
  assert.equal(r.usage.totalTokens, 650);
  assert.equal(r.hardExceeded, true);
});
