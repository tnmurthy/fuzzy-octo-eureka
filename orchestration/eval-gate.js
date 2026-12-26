#!/usr/bin/env node
// orchestration/eval-gate.js - Phase A Online Eval Gate (shadow scoring).
//
// Grades every finished run deterministically using trajectory-eval.js and
// quality-gatekeeper.js (zero model calls). Produces an eval_score (0-100),
// gate_verdict, trajectory_ok, and trajectory_flags saved to <runId>.eval.json
// and appended to runs.jsonl without blocking the run.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { evaluateTrajectory } = require('../trajectory-eval');
const { createQualityGatekeeper } = require('../quality-gatekeeper');

const MAX_DIFF_CHARS = 64 * 1024;
const FLAG_PENALTY = { high: 20, medium: 10, low: 3 };
const TEST_FILE_RE = /(?:^|\/)(?:__tests__\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$|test_.*\.py$|.*_test\.(?:py|go)$)/i;

function gitRead(worktree, args) {
  try {
    return execFileSync('git', ['-C', worktree, '-c', 'core.hooksPath=/dev/null', ...args], {
      encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (_) {
    return '';
  }
}

function collectWorktreeDiff(worktree, baseBranch = 'main') {
  if (!worktree || !fs.existsSync(worktree)) return { diffText: '', touchedFiles: [] };
  const hasBase = Boolean(gitRead(worktree, ['rev-parse', '--verify', `${baseBranch}..HEAD`]).trim()) ||
    Boolean(gitRead(worktree, ['rev-parse', '--verify', baseBranch]).trim());
  const committedFiles = hasBase
    ? gitRead(worktree, ['diff', '--name-only', `${baseBranch}..HEAD`]).split(/\r?\n/).filter(Boolean)
    : [];
  const dirtyFiles = gitRead(worktree, ['status', '--porcelain'])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim().replace(/^.* -> /, ''));
  const touchedFiles = Array.from(new Set([...committedFiles, ...dirtyFiles]));

  let diffText = hasBase ? gitRead(worktree, ['diff', `${baseBranch}..HEAD`]) : '';
  if (!diffText) diffText = gitRead(worktree, ['diff', 'HEAD']);
  if (diffText.length > MAX_DIFF_CHARS) diffText = diffText.slice(0, MAX_DIFF_CHARS);

  return { diffText, touchedFiles };
}

/**
 * Computes a deterministic shadow eval score (0-100) for a completed run.
 */
function evaluateRun({
  logText = null,
  logFile = '',
  worktree = '',
  baseBranch = 'main',
  exitCode = 0,
  status = 'done',
  agent = 'claude',
  traceId = '',
  diffText,
  touchedFiles,
} = {}) {
  let rawLog = logText;
  if (rawLog == null && logFile) {
    try { rawLog = fs.readFileSync(logFile, 'utf8'); } catch (_) { rawLog = ''; }
  }
  const traj = evaluateTrajectory(rawLog || '', { worktree });

  const wt = (diffText === undefined || touchedFiles === undefined)
    ? collectWorktreeDiff(worktree, baseBranch)
    : { diffText: diffText || '', touchedFiles: touchedFiles || [] };
  const finalDiff = diffText !== undefined ? String(diffText || '') : wt.diffText;
  const finalFiles = touchedFiles !== undefined ? touchedFiles : wt.touchedFiles;

  const isCodeEdit = traj.edits > 0 || finalFiles.length > 0;
  const hasUnverified = traj.flags.some((f) => f.type === 'unverified-edit');
  const testResults = isCodeEdit
    ? {
        ran: traj.verifications > 0,
        passed: exitCode === 0 && !hasUnverified,
        passCount: traj.verifications > 0 && exitCode === 0 && !hasUnverified ? 1 : 0,
        newTestsAdded: finalFiles.some((f) => TEST_FILE_RE.test(f)),
      }
    : {
        ran: true,
        passed: exitCode === 0,
        passCount: exitCode === 0 ? 1 : 0,
        newTestsAdded: true,
      };

  const gatekeeper = createQualityGatekeeper();
  const gate = gatekeeper.evaluate({
    diffText: finalDiff,
    touchedFiles: finalFiles,
    testResults,
  });

  // Noop runs have no tool calls by design; don't penalize them for no-steps.
  const activeFlags = agent === 'noop'
    ? traj.flags.filter((f) => f.type !== 'no-steps')
    : traj.flags;

  const penalty = activeFlags.reduce((sum, f) => sum + (FLAG_PENALTY[f.severity] || 0), 0);
  let evalScore = Math.max(0, Math.min(100, gate.totalScore - penalty));
  if (exitCode !== 0 || status !== 'done') {
    evalScore = Math.min(evalScore, 49);
  }

  let verdict = gate.verdict;
  if (evalScore < 60 || exitCode !== 0 || status !== 'done') verdict = 'REJECTED';
  else if (evalScore < 80 && verdict === 'PASSED') verdict = 'PASSED_WITH_WARNINGS';

  return {
    ...(traceId ? { trace_id: traceId } : {}),
    eval_score: Math.round(evalScore),
    gate_verdict: verdict,
    trajectory_ok: activeFlags.every((f) => f.severity !== 'high' && f.severity !== 'medium'),
    trajectory_flags: activeFlags.map((f) => f.type),
    details: {
      steps: traj.steps,
      edits: traj.edits,
      verifications: traj.verifications,
      flags: activeFlags,
      gate: {
        verdict: gate.verdict,
        totalScore: gate.totalScore,
        dimensions: gate.dimensions,
      },
    },
  };
}

function parseCliArgs(argv) {
  const opts = { logFile: '', worktree: '', baseBranch: 'main', exitCode: 0, status: 'done', agent: 'claude', traceId: '', outFile: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--log') opts.logFile = argv[++i] || '';
    else if (a === '--worktree') opts.worktree = argv[++i] || '';
    else if (a === '--base') opts.baseBranch = argv[++i] || 'main';
    else if (a === '--exit') opts.exitCode = Number(argv[++i]) || 0;
    else if (a === '--status') opts.status = argv[++i] || 'done';
    else if (a === '--agent') opts.agent = argv[++i] || 'claude';
    else if (a === '--trace-id') opts.traceId = argv[++i] || '';
    else if (a === '--out') opts.outFile = argv[++i] || '';
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = evaluateRun(opts);
  if (opts.outFile) {
    fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
    fs.writeFileSync(opts.outFile, JSON.stringify(result, null, 2) + '\n', 'utf8');
  }
  process.stdout.write(JSON.stringify(result) + '\n');
}

const SHADOW_ONLY_LEVELS = new Set(['review', 'readonly', 'read-only', 'plan', 'answer', 'document']);

/**
 * Tier-aware Phase B gate policy decision.
 * - Read-only/review tiers always remain shadow-only (never blocked).
 * - Mode 'off': disabled. 'flag': warn in PR body only. 'approval': hold for
 *   human review card (approvals.js). 'block' (default): hold as agent:failed.
 */
function gateDecision({ level = 'auto', evalScore, minEvalScore = 60, mode = 'block' } = {}) {
  const normLevel = String(level || 'auto').toLowerCase();
  if (SHADOW_ONLY_LEVELS.has(normLevel)) {
    return { action: 'shadow', blocked: false, reason: `tier "${normLevel}" is shadow-only` };
  }
  const normMode = String(mode || 'block').toLowerCase();
  const threshold = Number(minEvalScore);
  const score = Number.isFinite(Number(evalScore)) && evalScore !== null && evalScore !== undefined
    ? Number(evalScore)
    : null;
  if (normMode === 'off' || !(threshold > 0) || score === null) {
    return { action: 'allow', blocked: false, reason: null };
  }
  if (score >= threshold) {
    return { action: 'allow', blocked: false, reason: null };
  }
  const reason = `eval_score=${score}/100 below minimum ${threshold}`;
  if (normMode === 'flag') {
    return { action: 'flag', blocked: false, reason };
  }
  if (normMode === 'approval') {
    return { action: 'needs_approval', blocked: true, reason };
  }
  return { action: 'block', blocked: true, reason };
}

module.exports = { evaluateRun, collectWorktreeDiff, parseCliArgs, gateDecision, SHADOW_ONLY_LEVELS };
