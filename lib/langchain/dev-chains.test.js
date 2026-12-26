'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  listRepoFiles,
  findRelevantFiles,
  groundFilePaths,
  formatRepoFileList,
} = require('./repo-grounding');
const { splitSpecIntoSubtasks, subtasksToMarkdown } = require('./spec-splitter');
const { reviewDiff } = require('./pr-review');
const { analyzeRunLog } = require('./log-analyzer');
const { synthesizeAntidote } = require('./antidote-chain');
const { generateOpsDigest } = require('./ops-digest');
const { judgeOutput } = require('./eval-judge');
const {
  selectModelChain,
  invokeWithModelFallback,
  keepAliveForModel,
  RESIDENT_ROLES,
} = require('./model-router');
const { askOpsAgent } = require('./ops-agent');
const { probeLocalModel } = require('../../evals/model-preflight');

const makeStructuredMock = (output) => ({
  withStructuredOutput() {
    return {
      async invoke(messages, cfg) {
        assert.ok(Array.isArray(messages) && messages.length === 2);
        assert.ok(cfg && cfg.callbacks && cfg.callbacks.length === 1);
        assert.ok(cfg.signal);
        return output;
      },
    };
  },
});

const failingStructuredMock = (msg = 'boom') => ({
  withStructuredOutput() {
    return {
      async invoke() {
        throw new Error(msg);
      },
    };
  },
});

test('repo-grounding scans, ranks, ignores hidden/node_modules, and partitions paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-ground-'));
  try {
    fs.writeFileSync(path.join(dir, 'server.js'), '');
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    fs.mkdirSync(path.join(dir, 'lib'));
    fs.writeFileSync(path.join(dir, 'lib', 'auth.js'), '');
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'node_modules', 'ignored.js'), '');
    fs.mkdirSync(path.join(dir, '.git'));
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), '');

    const files = listRepoFiles(dir);
    assert.ok(files.includes('server.js'));
    assert.ok(files.includes('lib/auth.js'));
    assert.ok(!files.some((f) => f.includes('node_modules')));
    assert.ok(!files.some((f) => f.includes('.git')));

    const ranked = findRelevantFiles(files, 'fix auth middleware', 2);
    assert.equal(ranked[0], 'lib/auth.js');
    assert.match(formatRepoFileList(files, { query: 'auth' }), /lib\/auth\.js/);

    const grounded = groundFilePaths(['./server.js', 'ghost/missing.js'], files);
    assert.deepEqual(grounded, { existing: ['server.js'], proposed: ['ghost/missing.js'] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('splitSpecIntoSubtasks handles LangChain structured output and fallback', async () => {
  const spec = {
    title: 'Add audit log',
    implementationPlan: [{ step: 'Add schema', files: ['ledger-db.js'] }],
    acceptanceCriteria: ['Writes entries'],
  };
  const ok = await splitSpecIntoSubtasks({
    spec,
    repo: 'fuzzy-octo-eureka',
    llm: makeStructuredMock({
      subtasks: [
        {
          id: 'T1',
          title: 'Create table',
          summary: 'Add sqlite table.',
          files: ['ledger-db.js'],
          dependsOn: [],
          acceptanceCriteria: ['Table exists'],
          parallelizable: true,
        },
        {
          id: 'T1',
          title: 'Write tests',
          summary: 'Cover insert/query.',
          files: ['ledger-db.test.js'],
          dependsOn: ['T1'],
          acceptanceCriteria: ['Tests pass'],
          parallelizable: false,
        },
      ],
    }),
  });
  assert.equal(ok.source, 'langchain');
  assert.equal(ok.subtasks.length, 2);
  assert.equal(ok.subtasks[1].id, 'T2');
  assert.match(subtasksToMarkdown(ok.subtasks), /\*\*T1: Create table\*\*/);

  const fb = await splitSpecIntoSubtasks({ spec, useLangChain: false });
  assert.equal(fb.source, 'fallback');
  assert.equal(fb.subtasks.length, 1);
  await assert.rejects(() => splitSpecIntoSubtasks({ spec: {} }), /spec is required/);
});

test('reviewDiff layers LLM review atop code-auditor without dropping critical findings', async () => {
  const riskyDiff = [
    'diff --git a/app.js b/app.js',
    '+++ b/app.js',
    '+const x = eval(userInput);',
  ].join('\n');

  const res = await reviewDiff({
    diff: riskyDiff,
    llm: makeStructuredMock({
      summary: 'Looks great!',
      riskScore: 1,
      verdict: 'approve',
      findings: [{ file: 'app.js', severity: 'info', issue: 'Minor style note', suggestion: '' }],
    }),
  });
  assert.equal(res.source, 'langchain');
  assert.equal(res.review.verdict, 'request_changes');
  assert.ok(res.review.riskScore >= 8);
  assert.ok(res.review.findings.some((f) => f.source === 'static' && f.severity === 'critical'));
  assert.ok(res.review.findings.some((f) => f.source === 'llm'));

  const fb = await reviewDiff({ diff: riskyDiff, llm: failingStructuredMock('down') });
  assert.equal(fb.source, 'fallback');
  assert.equal(fb.review.verdict, 'request_changes');
});

test('analyzeRunLog classifies failures via LLM and regex fallback with redaction', async () => {
  const ok = await analyzeRunLog({
    log: 'ERROR: AssertionError in server.test.js:10 with ghp_1234567890abcdefghijklmnopqrstuvwxyz1234',
    llm: makeStructuredMock({
      rootCause: 'Assertion failed in server test.',
      failingStep: 'node --test',
      likelyFile: 'server.test.js',
      suggestedFix: 'Check response payload.',
      category: 'test_failure',
      retryable: false,
    }),
  });
  assert.equal(ok.source, 'langchain');
  assert.equal(ok.analysis.category, 'test_failure');

  const fbTimeout = await analyzeRunLog({
    log: 'FetchError: request timed out at foo.js:12',
    useLangChain: false,
  });
  assert.equal(fbTimeout.source, 'fallback');
  assert.equal(fbTimeout.analysis.category, 'timeout');
  assert.equal(fbTimeout.analysis.retryable, true);
  assert.equal(fbTimeout.analysis.likelyFile, 'foo.js');
});

test('synthesizeAntidote, generateOpsDigest, and judgeOutput work in LC and fallback modes', async () => {
  const anti = await synthesizeAntidote({
    incident: 'Hardcoded token leaked in PR',
    repo: 'fuzzy-octo-eureka',
    llm: makeStructuredMock({
      title: 'Block hardcoded secrets',
      rule: 'Run secret-scan before opening PRs.',
      rationale: 'Prevents credential leaks.',
      category: 'security',
      scope: 'repo',
      confidence: 0.95,
    }),
  });
  assert.equal(anti.source, 'langchain');
  assert.equal(anti.antidote.category, 'security');

  const antiFb = await synthesizeAntidote({
    incident: 'Missing auth check on route',
    useLangChain: false,
  });
  assert.equal(antiFb.source, 'fallback');
  assert.equal(antiFb.antidote.category, 'security');

  const digest = await generateOpsDigest({
    snapshot: { runs: [{ id: 'r1', status: 'failed' }], costUsd: 9.5 },
    llm: makeStructuredMock({
      headline: '1 failure needs attention.',
      highlights: [],
      stalledItems: ['r1'],
      costAlerts: ['High spend'],
      nextActions: ['Inspect r1'],
    }),
  });
  assert.equal(digest.source, 'langchain');
  assert.equal(digest.digest.headline, '1 failure needs attention.');

  const digestFb = await generateOpsDigest({
    snapshot: { runs: [{ id: 'r1', status: 'failed' }], costUsd: 9.5 },
    useLangChain: false,
  });
  assert.equal(digestFb.source, 'fallback');
  assert.equal(digestFb.digest.costAlerts.length, 1);

  const judged = await judgeOutput({
    task: 'Explain caching',
    output: 'Caching stores computed results for reuse.',
    llm: makeStructuredMock({
      score: 4,
      passed: true,
      strengths: ['Clear'],
      issues: [],
      reasoning: 'Accurate and concise.',
    }),
  });
  assert.equal(judged.source, 'langchain');
  assert.equal(judged.verdict.passed, true);

  const judgedFb = await judgeOutput({ task: 'x', output: 'short', useLangChain: false });
  assert.equal(judgedFb.source, 'fallback');
  assert.equal(judgedFb.verdict.passed, false);
});

test('model-router filters installed models and falls back across candidates', async () => {
  const chain = selectModelChain('code', {
    availableModels: ['gemma3:4b', 'qwen2.5-coder:3b'],
  });
  assert.deepEqual(chain, ['qwen2.5-coder:3b', 'gemma3:4b']);

  const tried = [];
  const res = await invokeWithModelFallback({
    taskType: 'code',
    availableModels: ['qwen2.5-coder:3b', 'gemma3:4b'],
    modelFactory: (m) => ({ name: m }),
    fn: async (m) => {
      tried.push(m);
      if (m === 'qwen2.5-coder:3b') throw new Error('model stuck');
      return 'recovered';
    },
  });
  assert.equal(res.model, 'gemma3:4b');
  assert.equal(res.result, 'recovered');
  assert.deepEqual(tried, ['qwen2.5-coder:3b', 'gemma3:4b']);
  assert.equal(res.attempts.length, 2);

  assert.equal(
    keepAliveForModel(RESIDENT_ROLES.primary),
    process.env.OLLAMA_RESIDENT_KEEP_ALIVE || '30m'
  );
  assert.equal(
    keepAliveForModel(RESIDENT_ROLES.fast),
    process.env.OLLAMA_RESIDENT_KEEP_ALIVE || '30m'
  );
  assert.equal(keepAliveForModel('qwen2.5-coder:3b'), '0');
});

test('askOpsAgent runs bounded read-only tool loop and falls back when disabled', async () => {
  let step = 0;
  const fakeBound = {
    async invoke() {
      step++;
      if (step === 1) {
        return {
          content: '',
          tool_calls: [{ id: 'tc1', name: 'list_runs', args: { status: 'failed', limit: 2 } }],
        };
      }
      return { content: 'Run r-99 failed due to timeout.', tool_calls: [] };
    },
  };
  const fakeLlm = { bindTools: () => fakeBound };
  const ok = await askOpsAgent({
    question: 'Which runs failed?',
    llm: fakeLlm,
    handlers: {
      getRuns: async ({ status }) => [{ id: 'r-99', status: status || 'failed' }],
    },
  });
  assert.equal(ok.source, 'langchain');
  assert.equal(ok.toolCalls.length, 1);
  assert.equal(ok.toolCalls[0].name, 'list_runs');
  assert.match(ok.answer, /r-99/);

  const fb = await askOpsAgent({
    question: 'Any failed runs?',
    useLangChain: false,
    handlers: {
      getRuns: async () => [{ id: 'r-42', status: 'failed', title: 'Deploy' }],
    },
  });
  assert.equal(fb.source, 'fallback');
  assert.match(fb.answer, /r-42/);
});

test('model-preflight supports opt-in LangChain llm probe', async () => {
  const ok = await probeLocalModel({
    model: 'gemma3:4b',
    useLangChain: true,
    llm: {
      async invoke() {
        return { content: 'ok' };
      },
    },
  });
  assert.equal(ok.ok, true);

  const err = await probeLocalModel({
    model: 'gemma3:4b',
    useLangChain: true,
    llm: {
      async invoke() {
        throw new Error('ECONNREFUSED');
      },
    },
  });
  assert.equal(err.ok, false);
  assert.match(err.error, /cannot reach Ollama/);
});
