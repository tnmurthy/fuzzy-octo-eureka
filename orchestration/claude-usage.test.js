// node --test orchestration/claude-usage.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'claude-usage.mjs');

function run(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-'));
  const json = path.join(dir, 'run.claude.json');
  if (content !== undefined) fs.writeFileSync(json, content);
  const ledger = path.join(dir, 'logs', 'ai-calls.jsonl');
  const res = spawnSync(process.execPath, [SCRIPT, json, ledger, 'run-1'], { encoding: 'utf8' });
  const lines = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { res, lines };
}

const reply = {
  type: 'result', result: 'Added the test.', is_error: false, total_cost_usd: 0.4213, duration_ms: 61000, num_turns: 9,
  usage: { input_tokens: 1200, cache_creation_input_tokens: 39000, cache_read_input_tokens: 150000, output_tokens: 4200 },
  modelUsage: { 'claude-sonnet-4-5-20250929': { costUSD: 0.4213 } },
};

test('records one ledger line with summed input tokens, cost and the run id', () => {
  const { res, lines } = run(JSON.stringify(reply));
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), 'Added the test.');
  assert.equal(lines.length, 1);
  const l = lines[0];
  assert.equal(l.provider, 'anthropic');
  assert.equal(l.model, 'claude-sonnet-4-5-20250929');
  assert.equal(l.purpose, 'dispatch');
  assert.equal(l.ok, true);
  assert.equal(l.input_tokens, 190200);
  assert.equal(l.output_tokens, 4200);
  assert.equal(l.cost_usd, 0.4213);
  assert.equal(l.ms, 61000);
  assert.equal(l.run_id, 'run-1');
  assert.match(l.id, /^[0-9a-f-]{36}$/);
});

test('an error result is recorded as not ok', () => {
  const { lines } = run(JSON.stringify({ ...reply, is_error: true, result: 'Max turns reached' }));
  assert.equal(lines[0].ok, false);
});

test('unreadable output: prints it raw, records ok:false, exits 0', () => {
  const { res, lines } = run('Error: not logged in');
  assert.equal(res.status, 0);
  assert.match(res.stdout, /not logged in/);
  assert.equal(lines[0].ok, false);
  assert.equal(lines[0].model, 'unknown');
  assert.equal(lines[0].cost_usd, 0);
});

test('missing output file still records the attempt', () => {
  const { res, lines } = run(undefined);
  assert.equal(res.status, 0);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].ok, false);
});

test('claude-usage records trace_id from CLI arg or AGENT_TRACE_ID env', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-trace-'));
  const json = path.join(dir, 'run.claude.json');
  fs.writeFileSync(json, JSON.stringify(reply));
  const ledger = path.join(dir, 'logs', 'ai-calls.jsonl');
  const r1 = spawnSync(process.execPath, [SCRIPT, json, ledger, 'run-1', 'trace-arg-1'], { encoding: 'utf8' });
  assert.equal(r1.status, 0);
  const r2 = spawnSync(process.execPath, [SCRIPT, json, ledger, 'run-2'], {
    encoding: 'utf8',
    env: { ...process.env, AGENT_TRACE_ID: 'trace-env-2' },
  });
  assert.equal(r2.status, 0);
  const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines[0].trace_id, 'trace-arg-1');
  assert.equal(lines[1].trace_id, 'trace-env-2');
});

test('hermes-usage records free ollama dispatch entry with trace_id and prints result', () => {
  const hermesScript = path.join(__dirname, 'hermes-usage.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hu-trace-'));
  const json = path.join(dir, 'run.hermes.json');
  fs.writeFileSync(json, JSON.stringify({
    type: 'result', agent: 'hermes', session_id: 'local-0123456789abcdef',
    result: 'Fixed the bug.', is_error: false, duration_ms: 4200, tokens: { total: 1200 },
  }));
  const ledger = path.join(dir, 'logs', 'ai-calls.jsonl');
  const res = spawnSync(process.execPath, [hermesScript, json, ledger, 'h-run-1', 'trace-h-1', 'gemma4:12b'], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), 'Fixed the bug.');
  const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].provider, 'ollama');
  assert.equal(lines[0].model, 'gemma4:12b');
  assert.equal(lines[0].purpose, 'dispatch');
  assert.equal(lines[0].cost_usd, 0);
  assert.equal(lines[0].output_tokens, 1200);
  assert.equal(lines[0].run_id, 'h-run-1');
  assert.equal(lines[0].trace_id, 'trace-h-1');
  assert.equal(lines[0].ok, true);
});
