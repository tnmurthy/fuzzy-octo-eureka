'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TaskSpecSchema,
  TASK_SPEC_PROMPT,
  sanitizeSpec,
  specToMarkdown,
  fallbackSpec,
  extractFileHints,
  formatContextInput,
  generateTaskSpec,
} = require('./task-spec');

test('TASK_SPEC_PROMPT handles braces safely inside prompt and context', async () => {
  const formatted = await TASK_SPEC_PROMPT.formatMessages({
    repo: 'fuzzy-octo-eureka',
    context: 'Config example: {"useLangChain": true}',
    prompt: 'Fix {broken} template parsing in server.js',
  });
  assert.equal(formatted.length, 2);
  assert.match(formatted[1].content, /\{"useLangChain": true\}/);
  assert.match(formatted[1].content, /Fix \{broken\} template parsing in server\.js/);
});

test('sanitizeSpec validates enums, dedupes, redacts secrets, and clamps control chars', () => {
  const cleaned = sanitizeSpec({
    title: '  Add\nhealth\tcheck  ',
    summary: 'Uses token sk-1234567890abcdefghijklmnopqrstuvwxyz123456',
    complexity: 'enormous',
    riskLevel: 'critical',
    filesToInspect: ['server.js', 'SERVER.JS', '  '],
    implementationPlan: [
      { step: '1. Add endpoint', details: 'Check db status', files: ['server.js', 'server.js'] },
      '2) Write unit tests',
      { step: '' },
    ],
    acceptanceCriteria: ['Returns 200', 'returns 200'],
    testStrategy: ['node --test'],
    openQuestions: ['Require auth?'],
  });

  assert.equal(cleaned.title, 'Add health check');
  assert.doesNotMatch(cleaned.summary, /sk-1234567890/);
  assert.equal(cleaned.complexity, 'medium');
  assert.equal(cleaned.riskLevel, 'medium');
  assert.deepEqual(cleaned.filesToInspect, ['server.js']);
  assert.equal(cleaned.implementationPlan.length, 2);
  assert.deepEqual(cleaned.implementationPlan[0].files, ['server.js']);
  assert.equal(cleaned.implementationPlan[1].step, 'Write unit tests');
  assert.deepEqual(cleaned.acceptanceCriteria, ['Returns 200']);
});

test('extractFileHints and fallbackSpec produce useful output when model is off', () => {
  assert.deepEqual(extractFileHints('Update lib/langchain/models.js and server.js'), [
    'lib/langchain/models.js',
    'server.js',
  ]);
  const spec = fallbackSpec('Add rate limiting to server.js before /api/dev/spec.', {
    repo: 'fuzzy-octo-eureka',
    safety: { safe: false, matchedPattern: 'rm -rf' },
  });
  assert.equal(spec.riskLevel, 'high');
  assert.ok(spec.filesToInspect.includes('server.js'));
  assert.ok(spec.implementationPlan.length >= 3);
  assert.ok(spec.acceptanceCriteria.length >= 3);
});

test('specToMarkdown formats structured spec and safety warning cleanly', () => {
  const md = specToMarkdown(
    {
      title: 'Add spec generator',
      summary: 'Generate implementation plans locally.',
      complexity: 'medium',
      riskLevel: 'high',
      filesToInspect: ['lib/langchain/task-spec.js'],
      implementationPlan: [
        {
          step: 'Create module',
          details: 'Use Zod schema.',
          files: ['lib/langchain/task-spec.js'],
        },
      ],
      acceptanceCriteria: ['Tests pass'],
      testStrategy: ['node --test lib/langchain/task-spec.test.js'],
      openQuestions: ['Enable by default?'],
    },
    { repo: 'fuzzy-octo-eureka', safety: { safe: false, matchedPattern: 'git push --force' } }
  );

  assert.match(md, /^# Add spec generator/m);
  assert.match(md, /Complexity: `medium`/);
  assert.match(md, /Safety Warning:.*git push --force/);
  assert.match(md, /## Implementation Plan/);
  assert.match(md, /- \[ \] Tests pass/);
});

test('formatContextInput combines context text and memories with redaction', () => {
  const out = formatContextInput('Note with ghp_1234567890abcdefghijklmnopqrstuvwxyz1234', [
    { title: 'Repo rule', content: 'Always keep maxRetries at 0.' },
  ]);
  assert.doesNotMatch(out, /ghp_1234567890/);
  assert.match(out, /Repo rule: Always keep maxRetries at 0\./);
  assert.equal(formatContextInput('', []), 'None provided.');
});

test('generateTaskSpec uses LangChain structured output, callbacks, and respects USE_LANGCHAIN', async () => {
  let seen = null;
  const mockLlm = {
    withStructuredOutput(schema) {
      assert.equal(schema, TaskSpecSchema);
      return {
        async invoke(messages, cfg) {
          seen = { messages, cfg };
          return {
            title: 'Add retry guard',
            summary: 'Prevent infinite retry loops in worker queue.',
            complexity: 'small',
            riskLevel: 'low',
            filesToInspect: ['agent-queue.js'],
            implementationPlan: [
              {
                step: 'Cap retries in agent-queue.js',
                details: 'Reject after 3 attempts.',
                files: ['agent-queue.js'],
              },
            ],
            acceptanceCriteria: ['Stops after 3 retries'],
            testStrategy: ['node --test agent-queue.test.js'],
            openQuestions: [],
          };
        },
      };
    },
  };

  const ok = await generateTaskSpec({
    prompt: 'Cap retries in agent-queue.js and avoid {crash} bugs',
    repo: 'fuzzy-octo-eureka',
    context: 'Max budget is local Ollama only.',
    memories: [{ title: 'Queue convention', content: 'Use atomic writes.' }],
    llm: mockLlm,
    model: 'gemma3:4b',
    timeoutMs: 5000,
  });

  assert.equal(ok.source, 'langchain');
  assert.equal(ok.fallbackReason, null);
  assert.equal(ok.spec.title, 'Add retry guard');
  assert.equal(ok.spec.complexity, 'small');
  assert.equal(ok.safety.safe, true);
  assert.match(ok.markdown, /# Add retry guard/);
  assert.equal(seen.cfg.callbacks.length, 1);
  assert.ok(seen.cfg.signal);

  const prev = process.env.USE_LANGCHAIN;
  delete process.env.USE_LANGCHAIN;
  try {
    const off = await generateTaskSpec({
      prompt: 'Add dark mode toggle to spec.html',
      repo: 'fuzzy-octo-eureka',
    });
    assert.equal(off.source, 'fallback');
    assert.match(off.fallbackReason, /USE_LANGCHAIN/i);
    assert.ok(off.spec.filesToInspect.includes('spec.html'));
  } finally {
    if (prev !== undefined) process.env.USE_LANGCHAIN = prev;
  }
});

test('generateTaskSpec falls back cleanly on model failure and escalates risky prompts', async () => {
  const failingLlm = {
    withStructuredOutput() {
      return {
        async invoke() {
          throw new Error('Ollama timeout');
        },
      };
    },
  };

  const res = await generateTaskSpec({
    prompt: 'Run rm -rf /tmp/cache before rebuilding',
    repo: 'fuzzy-octo-eureka',
    llm: failingLlm,
  });

  assert.equal(res.source, 'fallback');
  assert.equal(res.fallbackReason, 'Ollama timeout');
  assert.equal(res.safety.safe, false);
  assert.equal(res.safety.matchedPattern, 'rm -rf');
  assert.equal(res.spec.riskLevel, 'high');
  assert.match(res.markdown, /Safety Warning/);

  await assert.rejects(() => generateTaskSpec({ prompt: '   ' }), /prompt is required/);
});
