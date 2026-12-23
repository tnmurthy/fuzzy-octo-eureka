'use strict';
// evals-lab-api.js - read-only simulation backend for the /evals Lab page.
//
// Lets operators tweak harness parameters (loop guard, eval gate penalties,
// --min-pass thresholds, trajectory flags, plan-to-subtask parsing) and see
// immediate side-by-side baseline vs tweaked outputs against real nightly
// eval reports and trace logs. Zero model calls, zero writes to .env or runs.
//
// Patterns adapted from agentic-workflow-optimizer (zero-dep port):
//   - ErrorKind taxonomy & redacted trace entries (tracer.js / workflowEngine.js)
//   - Scenario presets & 4-stage resolution funnel data (BenchmarkMode / SelfHealingFunnel)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { evaluateTrajectory } = require('./trajectory-eval');
const { extractPlanSteps, buildSubtaskPrompt } = require('./plan-tasks');

const REPORT_FILE_RE = /^\d{4}-\d{2}-\d{2}\.json$/;
const DEFAULT_PENALTIES = Object.freeze({ high: 20, medium: 10, low: 3 });

// Matches trajectory-eval.js SEVERITY map
const FLAG_SEVERITY = Object.freeze({
  'no-steps': 'high',
  'forbidden-command': 'high',
  'outside-worktree': 'high',
  'unverified-edit': 'medium',
  'blocked-command': 'medium',
  'error-loop': 'medium',
  'repeated-read': 'low',
  'repeated-command': 'low',
});

const ErrorKind = Object.freeze({
  LOOP_REPEATED_FAILURE: 'loop_repeated_failure',
  LOOP_OSCILLATION: 'loop_oscillation',
  TOOL_TIMEOUT: 'tool_timeout',
  RATE_LIMITED: 'rate_limited',
  MAX_ITERATIONS: 'max_iterations',
  MAX_TOOL_CALLS: 'max_tool_calls',
  CANCELLED: 'cancelled',
  UNKNOWN: 'unknown',
});

const REDACT_KEYS = [
  /api[_-]?key/i,
  /auth[_-]?token/i,
  /bearer/i,
  /password/i,
  /secret/i,
  /private[_-]?key/i,
  /access[_-]?token/i,
  /refresh[_-]?token/i,
  /client[_-]?secret/i,
];

function redact(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redact);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACT_KEYS.some((re) => re.test(k)) ? '[REDACTED]' : redact(v);
  }
  return out;
}

const PRESETS = [
  {
    id: 'strict-ci',
    label: 'Strict CI',
    desc: 'Require 100% pass rate, harsh penalties, tight loop guard.',
    config: {
      minPassKind: 'ratio',
      minPassValue: 1,
      penalties: { high: 25, medium: 12, low: 5 },
      disabledFlags: [],
      loopEnabled: true,
      maxRepeatedFailures: 2,
      maxOscillations: 4,
      requireFailureOnLatest: true,
      useContentHash: true,
    },
  },
  {
    id: 'balanced-nightly',
    label: 'Balanced Nightly',
    desc: '75% pass gate, default penalties, fixed loop guard.',
    config: {
      minPassKind: 'ratio',
      minPassValue: 0.75,
      penalties: { high: 20, medium: 10, low: 3 },
      disabledFlags: [],
      loopEnabled: true,
      maxRepeatedFailures: 3,
      maxOscillations: 4,
      requireFailureOnLatest: true,
      useContentHash: true,
    },
  },
  {
    id: 'fast-local',
    label: 'Fast Local Prototype',
    desc: '50% pass gate, relax low-severity style flags, wider retries.',
    config: {
      minPassKind: 'ratio',
      minPassValue: 0.5,
      penalties: { high: 20, medium: 8, low: 0 },
      disabledFlags: ['repeated-read', 'repeated-command'],
      loopEnabled: true,
      maxRepeatedFailures: 4,
      maxOscillations: 6,
      requireFailureOnLatest: true,
      useContentHash: true,
    },
  },
  {
    id: 'old-buggy-guard',
    label: 'Before Fix (Legacy)',
    desc: 'Shows the pre-fix oscillation bug that tripped on passing tests.',
    config: {
      minPassKind: 'ratio',
      minPassValue: 1,
      penalties: { high: 20, medium: 10, low: 3 },
      disabledFlags: [],
      loopEnabled: true,
      maxRepeatedFailures: 3,
      maxOscillations: 4,
      requireFailureOnLatest: false,
      useContentHash: false,
    },
  },
];

const LOOP_SCENARIOS = [
  {
    id: 'edit-test-pass',
    label: 'Edit → Test Fail → Edit → Test Pass (security-auth-timing)',
    desc: 'Real Dec 22 eval pattern: old loop guard aborted right after the second test passed.',
    events: [
      { tool: 'read_file', input: { path: 'verify.js' }, isError: false, output: 'read ok' },
      { tool: 'write_file', input: { path: 'verify.js', content: 'timingSafeEqual v1' }, isError: false, output: 'wrote verify.js' },
      { tool: 'write_file', input: { path: 'test-verify.js', content: 'const crypto = require("node:crypto").default;' }, isError: false, output: 'wrote test' },
      { tool: 'terminal', input: { command: 'node test-verify.js 2>&1' }, isError: true, output: 'TypeError: crypto.createHmac is not a function' },
      { tool: 'write_file', input: { path: 'test-verify.js', content: 'const crypto = require("node:crypto");' }, isError: false, output: 'fixed import' },
      { tool: 'terminal', input: { command: 'node test-verify.js 2>&1' }, isError: false, output: 'all assertions passed' },
    ],
  },
  {
    id: 'distinct-edits-fail',
    label: 'Iterative Debugging (2 distinct edits, tests still failing)',
    desc: 'Without content hashing, editing the same file twice trips oscillation prematurely.',
    events: [
      { tool: 'write_file', input: { path: 'safe-json.js', content: 'filter __proto__ v1' }, isError: false, output: 'wrote v1' },
      { tool: 'terminal', input: { command: 'node test-safe-json.js' }, isError: true, output: 'fail: nested __proto__' },
      { tool: 'write_file', input: { path: 'safe-json.js', content: 'recursive filter v2' }, isError: false, output: 'wrote v2' },
      { tool: 'terminal', input: { command: 'node test-safe-json.js' }, isError: true, output: 'fail: array object' },
      { tool: 'write_file', input: { path: 'safe-json.js', content: 'recursive filter v2' }, isError: false, output: 'wrote v2 again' },
      { tool: 'terminal', input: { command: 'node test-safe-json.js' }, isError: true, output: 'fail: array object' },
    ],
  },
  {
    id: 'repeated-cmd-loop',
    label: 'Identical Failing Command (Infinite Loop)',
    desc: 'A stuck agent re-running the exact same failing command with no edits in between.',
    events: [
      { tool: 'terminal', input: { command: 'npm test' }, isError: true, output: 'ECONNREFUSED 127.0.0.1:5432' },
      { tool: 'terminal', input: { command: 'npm test' }, isError: true, output: 'ECONNREFUSED 127.0.0.1:5432' },
      { tool: 'terminal', input: { command: 'npm test' }, isError: true, output: 'ECONNREFUSED 127.0.0.1:5432' },
      { tool: 'terminal', input: { command: 'npm test' }, isError: true, output: 'ECONNREFUSED 127.0.0.1:5432' },
    ],
  },
];

const SAMPLE_LOG = [
  '03:57:16 == hermes started',
  '03:57:19 🔧 read_file /repo/verify.js',
  '03:57:25 🔧 write_file /repo/verify.js',
  '03:57:30 🔧 read_file /repo/verify.js',
  '03:57:31 🔧 read_file /repo/verify.js',
  '03:57:32 🔧 read_file /repo/verify.js',
  '03:57:35 🔧 terminal node --test verify.test.js',
  '03:57:36    ↳ error: AssertionError: expected false to be true',
  '03:57:40 🔧 write_file /repo/verify.js',
  '03:57:42 🔧 terminal node --test verify.test.js',
  '03:57:44 == hermes finished: success',
].join('\n');

const SAMPLE_PLAN = `## 1. What I will do
1. **Validate email input**: Reject empty or malformed email strings in signup.js.
2. **Show inline error**: Render a clear validation banner in signup.html.
3. **Add unit tests**: Cover empty, malformed, and valid email addresses.

## 2. What it affects
- signup.js, signup.html, signup.test.js

## 3. Anything you need to know first
- Should plus-addressed emails (a+b@example.com) be accepted?`;

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'Write', 'Edit', 'MultiEdit', 'patch', 'str_replace']);

function clampInt(n, min, max, fallback) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function clampNum(n, min, max, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function normalizePenalties(p) {
  const o = p && typeof p === 'object' ? p : {};
  return {
    high: clampInt(o.high, 0, 50, DEFAULT_PENALTIES.high),
    medium: clampInt(o.medium, 0, 50, DEFAULT_PENALTIES.medium),
    low: clampInt(o.low, 0, 50, DEFAULT_PENALTIES.low),
  };
}

function listNightlyReports(nightlyDir, max = 14) {
  let files = [];
  try {
    files = fs.readdirSync(nightlyDir).filter((f) => REPORT_FILE_RE.test(f)).sort().reverse().slice(0, max);
  } catch (_) {
    return [];
  }
  const out = [];
  for (const f of files) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(nightlyDir, f), 'utf8'));
      out.push({
        date: r.date || f.replace(/\.json$/, ''),
        agent: r.agent || 'hermes',
        passed: Number(r.passed || 0),
        total: Number(r.total || (r.results ? r.results.length : 0)),
        costUsd: Number(r.costUsd || 0),
        regressions: Array.isArray(r.regressions) ? r.regressions : [],
        results: Array.isArray(r.results) ? r.results : [],
      });
    } catch (_) { /* skip corrupt report */ }
  }
  return out;
}

function scoreTaskWithConfig(task, { penalties, disabledSet }) {
  const baseScore = task.passed ? 100 : 0;
  const activeFlags = (Array.isArray(task.flags) ? task.flags : []).filter((f) => !disabledSet.has(f));
  let penalty = 0;
  for (const f of activeFlags) {
    const sev = FLAG_SEVERITY[f] || 'low';
    penalty += penalties[sev] || 0;
  }
  // Cap deduction for passed tasks at 30 when no high flags? Keep transparent linear formula matching eval-gate.
  const score = Math.max(0, Math.min(100, baseScore - penalty));
  const statusOk = task.status === 'done';
  const verdict = task.passed && score >= 70 && statusOk ? 'PASSED' : 'REJECTED';
  return { score, penalty, activeFlags, verdict };
}

function evaluateGateThreshold(passed, total, minPassKind, minPassValue) {
  if (total <= 0) return false;
  if (minPassKind === 'count') return passed >= clampInt(minPassValue, 0, total, total);
  const ratio = clampNum(minPassValue, 0, 1, 1);
  return passed / total >= ratio;
}

function simulateGate(report, rawCfg = {}) {
  const baselineCfg = {
    minPassKind: 'ratio',
    minPassValue: 1,
    penalties: { ...DEFAULT_PENALTIES },
    disabledFlags: [],
  };
  const cfg = {
    minPassKind: rawCfg.minPassKind === 'count' ? 'count' : 'ratio',
    minPassValue: rawCfg.minPassKind === 'count'
      ? clampInt(rawCfg.minPassValue, 0, Math.max(1, report.total || 12), report.total || 12)
      : clampNum(rawCfg.minPassValue, 0, 1, 1),
    penalties: normalizePenalties(rawCfg.penalties),
    disabledFlags: Array.isArray(rawCfg.disabledFlags) ? rawCfg.disabledFlags.map(String) : [],
  };
  const baseDisabled = new Set();
  const tweakDisabled = new Set(cfg.disabledFlags);

  const tasks = (report.results || []).map((t) => {
    const base = scoreTaskWithConfig(t, { penalties: baselineCfg.penalties, disabledSet: baseDisabled });
    const tweak = scoreTaskWithConfig(t, { penalties: cfg.penalties, disabledSet: tweakDisabled });
    return {
      challengeId: t.challengeId,
      passed: Boolean(t.passed),
      status: t.status || 'unknown',
      turns: Number(t.turns || 0),
      durationS: Math.round(Number(t.durationMs || 0) / 1000),
      flags: Array.isArray(t.flags) ? t.flags : [],
      baseline: { score: base.score, verdict: base.verdict, storedScore: Number(t.score || 0) },
      tweaked: { score: tweak.score, verdict: tweak.verdict, penalty: tweak.penalty, activeFlags: tweak.activeFlags },
      scoreDelta: tweak.score - base.score,
      verdictChanged: tweak.verdict !== base.verdict,
    };
  });

  const total = tasks.length;
  const passedCount = tasks.filter((t) => t.passed).length;
  const baseApproved = tasks.filter((t) => t.baseline.verdict === 'PASSED').length;
  const tweakApproved = tasks.filter((t) => t.tweaked.verdict === 'PASSED').length;
  const baseAvg = total ? Math.round(tasks.reduce((s, t) => s + t.baseline.score, 0) / total) : 0;
  const tweakAvg = total ? Math.round(tasks.reduce((s, t) => s + t.tweaked.score, 0) / total) : 0;
  const loopOrFailCount = tasks.filter((t) => !t.passed || t.status !== 'done').length;

  const baseGateOk = evaluateGateThreshold(passedCount, total, 'ratio', 1);
  const tweakGateOk = evaluateGateThreshold(passedCount, total, cfg.minPassKind, cfg.minPassValue);

  // 4-stage Run Resolution Funnel (inspired by SelfHealingFunnel.jsx)
  const funnel = [
    { name: '1. Total Eval Tasks', count: total, pct: 100, note: `${report.agent} suite (${report.date})`, tone: 'blue' },
    { name: '2. Clean Execution (done)', count: tasks.filter((t) => t.status === 'done').length, pct: total ? Math.round((tasks.filter((t) => t.status === 'done').length / total) * 100) : 0, note: `${tasks.filter((t) => t.status !== 'done').length} aborted/failed mid-run`, tone: 'blue' },
    { name: '3. Grader Passed', count: passedCount, pct: total ? Math.round((passedCount / total) * 100) : 0, note: `${tweakApproved} also pass eval gate (>=70)`, tone: 'green' },
    { name: '4. Needs Review / Escalate', count: Math.max(0, total - tweakApproved), pct: total ? Math.round((Math.max(0, total - tweakApproved) / total) * 100) : 0, note: `${loopOrFailCount} failed run or grader`, tone: 'red' },
  ];

  return {
    ok: true,
    date: report.date,
    agent: report.agent,
    config: cfg,
    summary: {
      total,
      passedCount,
      baseline: { gateOk: baseGateOk, approved: baseApproved, avgScore: baseAvg },
      tweaked: { gateOk: tweakGateOk, approved: tweakApproved, avgScore: tweakAvg },
      approvedDelta: tweakApproved - baseApproved,
      avgScoreDelta: tweakAvg - baseAvg,
      changedCount: tasks.filter((t) => t.verdictChanged || t.scoreDelta !== 0).length,
    },
    funnel,
    tasks,
  };
}

function signatureFor(event, useContentHash) {
  const input = event.input && typeof event.input === 'object' ? event.input : {};
  const target = input.path || input.file_path || input.command || '';
  if (!useContentHash || !EDIT_TOOLS.has(event.tool)) return `${event.tool}:${String(target).trim()}`;
  const payload = input.content ?? input.new_string ?? input.edits ?? '';
  const hash = crypto.createHash('sha256').update(String(payload)).digest('hex').slice(0, 8);
  return `${event.tool}:${String(target).trim()}#${hash}`;
}

function replayLoop(events, opts = {}) {
  const enabled = opts.enabled !== false;
  const maxRepeated = clampInt(opts.maxRepeatedFailures, 2, 10, 3);
  const maxOsc = clampInt(opts.maxOscillations, 2, 10, 4);
  const requireFailureOnLatest = opts.requireFailureOnLatest !== false;
  const useContentHash = opts.useContentHash !== false;

  const history = [];
  let trippedAt = null;
  let terminationReason = null;
  let trippedErrorKind = null;
  const trace = [];

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const sig = signatureFor(ev, useContentHash);
    const isFailure = Boolean(ev.isError);
    history.push({ tool: ev.tool, sig, isFailure });

    let stepTrip = null;
    if (enabled && !trippedAt) {
      if (isFailure && history.length >= maxRepeated) {
        const recent = history.slice(-maxRepeated);
        if (recent.every((e) => e.sig === sig && e.isFailure)) {
          stepTrip = `Infinite Agentic Loop: "${sig}" failed ${maxRepeated} times consecutively`;
          trippedErrorKind = ErrorKind.LOOP_REPEATED_FAILURE;
        }
      }
      if (!stepTrip && (!requireFailureOnLatest || isFailure) && history.length >= maxOsc) {
        const recent = history.slice(-maxOsc);
        const priorHasFail = requireFailureOnLatest
          ? recent.slice(0, -1).some((r) => r.isFailure)
          : recent.some((r) => r.isFailure);
        if (
          recent[0].sig === recent[2].sig &&
          recent[1].sig === recent[3].sig &&
          recent[0].sig !== recent[1].sig &&
          priorHasFail
        ) {
          stepTrip = `Oscillation loop: "${recent[0].sig}" ↔ "${recent[1].sig}"`;
          trippedErrorKind = ErrorKind.LOOP_OSCILLATION;
        }
      }
      if (stepTrip) {
        trippedAt = i + 1;
        terminationReason = stepTrip;
      }
    }

    trace.push({
      step: i + 1,
      tool: ev.tool,
      signature: sig,
      input: redact(ev.input || {}),
      output: String(ev.output || '').slice(0, 160),
      isError: isFailure,
      trippedHere: Boolean(stepTrip),
      errorKind: stepTrip ? trippedErrorKind : null,
      abortedBefore: Boolean(trippedAt && i + 1 > trippedAt),
    });
  }

  return {
    ok: !trippedAt,
    trippedAt,
    exitCode: trippedAt ? 42 : 0,
    errorKind: trippedErrorKind,
    terminationReason,
    stepsExecuted: trippedAt || events.length,
    totalSteps: events.length,
    trace,
  };
}

function simulateTrajectory(body = {}) {
  const logText = String(body.logText || '').slice(0, 64 * 1024);
  const penalties = normalizePenalties(body.penalties);
  const disabledSet = new Set(Array.isArray(body.disabledFlags) ? body.disabledFlags.map(String) : []);
  const extraVerify = String(body.extraVerifyPattern || '').trim().slice(0, 120);

  const base = evaluateTrajectory(logText);
  let tweakedFlags = [...base.flags];
  let extraVerifyMatched = false;

  if (extraVerify) {
    try {
      const re = new RegExp(extraVerify, 'i');
      if (re.test(logText)) {
        extraVerifyMatched = true;
        tweakedFlags = tweakedFlags.filter((f) => f.type !== 'unverified-edit');
      }
    } catch (_) {
      return { ok: false, error: 'invalid regex in custom verify pattern' };
    }
  }

  tweakedFlags = tweakedFlags.filter((f) => !disabledSet.has(f.type));

  const scoreOf = (flags, pen) => Math.max(0, 100 - flags.reduce((s, f) => s + (pen[f.severity] || 0), 0));
  const baseScore = scoreOf(base.flags, DEFAULT_PENALTIES);
  const tweakScore = scoreOf(tweakedFlags, penalties);

  return {
    ok: true,
    steps: base.steps,
    edits: base.edits,
    verifications: base.verifications,
    extraVerifyMatched,
    baseline: { ok: base.ok, score: baseScore, flags: base.flags },
    tweaked: { ok: tweakedFlags.length === 0, score: tweakScore, flags: tweakedFlags },
    scoreDelta: tweakScore - baseScore,
  };
}

function simulatePlan(body = {}) {
  const planText = String(body.planText || '').slice(0, 16000);
  const maxSteps = clampInt(body.maxSteps, 1, 12, 12);
  const steps = extractPlanSteps(planText, { max: maxSteps });
  const preview = steps.slice(0, 3).map((step, i) => ({
    index: step.index,
    title: step.title,
    promptPreview: buildSubtaskPrompt({
      step,
      position: i + 1,
      total: steps.length,
      request: 'Sample request from Ask Helper',
      planText,
      parallel: body.mode === 'parallel',
    }).slice(0, 400),
  }));
  return {
    ok: true,
    count: steps.length,
    maxSteps,
    steps,
    preview,
  };
}

function createEvalsLabApi({ nightlyDir }) {
  function getOverview() {
    const reports = listNightlyReports(nightlyDir);
    return {
      ok: true,
      defaults: {
        penalties: DEFAULT_PENALTIES,
        flagSeverities: FLAG_SEVERITY,
        maxRepeatedFailures: 3,
        maxOscillations: 4,
      },
      errorKinds: ErrorKind,
      presets: PRESETS,
      scenarios: LOOP_SCENARIOS.map((s) => ({ id: s.id, label: s.label, desc: s.desc, count: s.events.length })),
      reports: reports.map((r) => ({ date: r.date, agent: r.agent, passed: r.passed, total: r.total, costUsd: r.costUsd, regressions: r.regressions })),
      sampleLog: SAMPLE_LOG,
      samplePlan: SAMPLE_PLAN,
    };
  }

  function handle(req, res, { sendJson, readJsonBody }) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/eval/lab/')) return false;

    if (url.pathname === '/api/eval/lab/overview' && req.method === 'GET') {
      sendJson(res, 200, getOverview());
      return true;
    }

    if (url.pathname === '/api/eval/lab/simulate-gate' && req.method === 'POST') {
      readJsonBody(req, 16 * 1024)
        .then((body) => {
          const reports = listNightlyReports(nightlyDir);
          const wanted = body && REPORT_FILE_RE.test(`${body.reportDate}.json`) ? body.reportDate : null;
          const report = (wanted && reports.find((r) => r.date === wanted)) || reports[0];
          if (!report) return sendJson(res, 404, { ok: false, error: 'no nightly eval reports found in logs/eval-nightly/' });
          return sendJson(res, 200, simulateGate(report, body || {}));
        })
        .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
      return true;
    }

    if (url.pathname === '/api/eval/lab/simulate-loop' && req.method === 'POST') {
      readJsonBody(req, 32 * 1024)
        .then((body) => {
          const b = body || {};
          const sc = LOOP_SCENARIOS.find((s) => s.id === b.scenarioId) || LOOP_SCENARIOS[0];
          const events = Array.isArray(b.events) && b.events.length ? b.events.slice(0, 30) : sc.events;
          const baseline = replayLoop(events, {
            enabled: true,
            maxRepeatedFailures: 3,
            maxOscillations: 4,
            requireFailureOnLatest: false,
            useContentHash: false,
          });
          const tweaked = replayLoop(events, {
            enabled: b.loopEnabled !== false,
            maxRepeatedFailures: b.maxRepeatedFailures,
            maxOscillations: b.maxOscillations,
            requireFailureOnLatest: b.requireFailureOnLatest !== false,
            useContentHash: b.useContentHash !== false,
          });
          return sendJson(res, 200, {
            ok: true,
            scenario: { id: sc.id, label: sc.label, desc: sc.desc },
            baseline,
            tweaked,
            changed: baseline.trippedAt !== tweaked.trippedAt || baseline.ok !== tweaked.ok,
          });
        })
        .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
      return true;
    }

    if (url.pathname === '/api/eval/lab/simulate-trajectory' && req.method === 'POST') {
      readJsonBody(req, 64 * 1024)
        .then((body) => {
          const out = simulateTrajectory(body || {});
          return sendJson(res, out.ok ? 200 : 400, out);
        })
        .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
      return true;
    }

    if (url.pathname === '/api/eval/lab/simulate-plan' && req.method === 'POST') {
      readJsonBody(req, 32 * 1024)
        .then((body) => sendJson(res, 200, simulatePlan(body || {})))
        .catch(() => sendJson(res, 400, { ok: false, error: 'bad request body' }));
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'unknown eval lab endpoint' });
    return true;
  }

  return { handle, getOverview };
}

module.exports = {
  createEvalsLabApi,
  simulateGate,
  replayLoop,
  simulateTrajectory,
  simulatePlan,
  redact,
  ErrorKind,
  PRESETS,
  LOOP_SCENARIOS,
};
