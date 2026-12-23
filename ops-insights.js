'use strict';
// ops-insights.js - Smart Action Inbox & automated Ops/Memory hygiene engine.
//
// Closes the loop on existing signals in this repo (zero LLM calls):
//   1. Plans waiting for Go ahead / subtask split (runs.jsonl)
//   2. Failed / rejected runs with draft Antidote rules (eval-gate + runs.jsonl)
//   3. Near-duplicate memory clusters & safe dedupe keeping newest (context-view.js)
//   4. Repos with zero shared memories + 1-click safe repo indexer
//   5. Split project naming & paid-cap warnings
//
// Pure functions for inbox/dedupe/drafting; filesystem reads only inside draftRepoIndex().

const fs = require('fs');
const path = require('path');
const { analyzeHygiene } = require('./context-view');
const { hashVectorize, computeCosineSimilarity } = require('./vector-cluster-engine');

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DUP_THRESHOLD = 0.72;

const normRepo = (s) => String(s || '').replace(/^\d+[_-]/, '').toLowerCase().trim();

/** Group near-duplicate episodic memories via connected components, keeping the newest per group. */
function computeDuplicateGroups(entries = [], { threshold = DUP_THRESHOLD } = {}) {
  const valid = entries.filter((e) => e && e.id && e.content);
  const vecs = valid.map((e) => hashVectorize(`${e.title || ''} ${e.content || ''}`));
  const parent = valid.map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < valid.length; i += 1) {
    for (let j = i + 1; j < valid.length; j += 1) {
      const a = valid[i];
      const b = valid[j];
      if ((a.projectId || 'global') !== (b.projectId || 'global')) continue;
      if (computeCosineSimilarity(vecs[i], vecs[j]) >= threshold) union(i, j);
    }
  }

  const clusters = new Map();
  for (let i = 0; i < valid.length; i += 1) {
    const r = find(i);
    if (!clusters.has(r)) clusters.set(r, []);
    clusters.get(r).push(valid[i]);
  }

  const groups = [];
  const removeIds = new Set();
  for (const list of clusters.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const keep = sorted[0];
    const drop = sorted.slice(1);
    drop.forEach((d) => removeIds.add(d.id));
    groups.push({
      project: keep.projectId || 'global',
      keepId: keep.id,
      keepTitle: String(keep.title || 'Untitled').slice(0, 120),
      dropCount: drop.length,
      dropIds: drop.map((d) => d.id),
    });
  }

  groups.sort((a, b) => b.dropCount - a.dropCount);
  const kept = valid.filter((e) => !removeIds.has(e.id));
  return { kept, removedCount: removeIds.size, removeIds: [...removeIds], groups };
}

/** Build a concrete, concise Antidote proposal from a failed or rejected run. */
function draftAntidoteForRun(run) {
  const repo = run.repo ? path.basename(String(run.repo).replace(/[\\/]+$/, '')) : 'general';
  const flags = Array.isArray(run.trajectory_flags) ? [...new Set(run.trajectory_flags)] : [];
  let symptom = `${run.status || 'failed'} run on ${repo}`;
  let antidote = `Before finishing work on ${repo}, verify changes and review the failure log for run ${run.id}.`;

  if (flags.includes('unverified-edit')) {
    symptom = `Unverified edits on ${repo}`;
    antidote = `In ${repo}, always run the repo's test command after every edit before finishing.`;
  } else if (flags.includes('error-loop') || run.exit_code === 42) {
    symptom = `Repeated failure loop (exit 42) on ${repo}`;
    antidote = `In ${repo}, stop repeating the same failing command; inspect the error output and change approach before re-running.`;
  } else if (flags.includes('outside-worktree')) {
    symptom = `File access outside worktree on ${repo}`;
    antidote = `Keep all file reads/writes strictly inside the assigned git worktree for ${repo}.`;
  } else if (run.exit_code === 75) {
    symptom = `Local model lock timeout (exit 75) on ${repo}`;
    antidote = `Serialize Hermes runs or wait for the current local-model job to complete before dispatching on ${repo}.`;
  } else if (run.gate_verdict === 'REJECTED') {
    symptom = `Eval gate rejected (${run.eval_score ?? '?'}/100) on ${repo}`;
    antidote = `In ${repo}, ensure edits pass tests and avoid flagged trajectory patterns (${flags.join(', ') || 'check eval.json'}).`;
  }

  return {
    runId: run.id,
    repo,
    pattern: `${repo}: ${symptom}`,
    symptom,
    antidote,
    scope: [repo, ...flags].slice(0, 5),
  };
}

/** Detect normalized project-name collisions such as "01_Foo" vs "Foo". */
function findSplitProjects(entries = []) {
  const byNorm = new Map();
  for (const e of entries) {
    const p = String(e.projectId || e.project || 'global').trim();
    if (!p || p === 'global' || p === 'all') continue;
    const key = normRepo(p);
    if (!byNorm.has(key)) byNorm.set(key, new Set());
    byNorm.get(key).add(p);
  }
  return [...byNorm.values()].filter((s) => s.size > 1).map((s) => [...s].sort());
}

/** Build the unified "Needs You" Action Inbox. Pure. */
function buildActionInbox({ runs = [], memories = [], repos = [], cap = null, existingAntidotes = [], now = Date.now() }) {
  const items = [];
  const childrenByParent = new Set(runs.map((r) => r.parent).filter(Boolean));
  const antidoteRunIds = new Set(
    existingAntidotes.map((a) => (a && a.runId) || '').filter(Boolean)
  );

  // 1. Finished plans waiting for human Go ahead / subtask split
  const pendingPlans = runs
    .filter((r) => r.kind === 'plan' && r.status === 'done' && !childrenByParent.has(r.id))
    .sort((a, b) => String(b.finished_at || b.started_at || '').localeCompare(String(a.finished_at || a.started_at || '')))
    .slice(0, 5);
  for (const p of pendingPlans) {
    items.push({
      id: `plan:${p.id}`,
      kind: 'plan',
      priority: 'high',
      title: `Plan ready: ${String(p.task || p.id).slice(0, 80)}`,
      detail: `Approve or break into subtasks on ${p.repo ? path.basename(String(p.repo)) : 'repo'}.`,
      href: `/agents#t=${encodeURIComponent(p.id)}`,
      cta: 'Review plan →',
    });
  }

  // 2. Recent failed/rejected runs -> propose Antidote rules
  const proposedAntidotes = [];
  const recentBad = runs
    .filter((r) => {
      if (!r || !r.id) return false;
      const bad = ['failed', 'timed_out', 'stale'].includes(r.status) || r.gate_verdict === 'REJECTED';
      if (!bad) return false;
      const ts = Date.parse(r.finished_at || r.started_at || '');
      return !Number.isFinite(ts) || now - ts <= WEEK_MS;
    })
    .sort((a, b) => String(b.finished_at || b.started_at || '').localeCompare(String(a.finished_at || a.started_at || '')))
    .slice(0, 4);

  for (const r of recentBad) {
    if (!antidoteRunIds.has(r.id)) {
      const proposal = draftAntidoteForRun(r);
      proposedAntidotes.push(proposal);
      items.push({
        id: `antidote:${r.id}`,
        kind: 'antidote',
        priority: 'medium',
        title: proposal.pattern,
        detail: `Draft antidote: ${proposal.antidote}`,
        action: { type: 'approve-antidote', runId: r.id, payload: proposal },
        href: `/agents#t=${encodeURIComponent(r.id)}`,
        cta: 'Approve antidote',
      });
    }
  }

  // 3. Memory hygiene: near-duplicate clusters
  const normalizedForHygiene = memories.map((m) => ({
    ...m,
    project: m.projectId || 'global',
    shared: false,
    private: false,
    local: true,
  }));
  const { hygiene } = analyzeHygiene(normalizedForHygiene);
  const dupResult = computeDuplicateGroups(memories);
  if (dupResult.removedCount > 0) {
    items.push({
      id: 'hygiene:duplicates',
      kind: 'hygiene',
      priority: dupResult.removedCount >= 5 ? 'high' : 'medium',
      title: `${dupResult.removedCount} redundant near-duplicate memories found`,
      detail: `${dupResult.groups.length} cluster(s) crowd top-3 agent retrieval. Safe cleanup keeps the newest entry and saves a .bak backup.`,
      action: { type: 'dedupe-apply' },
      href: '/context',
      cta: 'Dedupe (keep newest)',
    });
  }

  // 4. Split project naming
  const splitProjects = findSplitProjects(memories);
  if (splitProjects.length) {
    items.push({
      id: 'hygiene:split-projects',
      kind: 'hygiene',
      priority: 'low',
      title: `Split project naming (${splitProjects.map((g) => g.join(' vs ')).join(', ')})`,
      detail: 'Same repo stored under two names splits shared memory retrieval.',
      href: '/context',
      cta: 'Inspect in Context →',
    });
  }

  // 5. Orphan repos (0 memories in brain)
  const memProjects = new Set(memories.map((m) => normRepo(m.projectId || '')));
  const orphanRepos = (repos || [])
    .filter((r) => r && r.name && r.exists !== false && !memProjects.has(normRepo(r.name)))
    .map((r) => ({ name: r.name, path: r.path || null }));
  for (const repo of orphanRepos.slice(0, 4)) {
    items.push({
      id: `orphan:${repo.name}`,
      kind: 'context-gap',
      priority: 'medium',
      title: `No shared context for ${repo.name}`,
      detail: 'Index README.md / package.json / AGENTS.md so agents stop flying blind on this repo.',
      action: { type: 'index-repo', repo: repo.name },
      cta: 'Index repo',
    });
  }

  // 6. Paid run budget warning
  if (cap && cap.cap > 0 && cap.used / cap.cap >= 0.8) {
    items.push({
      id: 'budget:paid-cap',
      kind: 'budget',
      priority: cap.used >= cap.cap ? 'high' : 'medium',
      title: `Daily Expert budget at ${cap.used}/${cap.cap}`,
      detail: cap.used >= cap.cap ? 'New paid runs are capped; local Hermes stays free.' : 'Approaching daily paid limit.',
      href: '/agents/ops',
      cta: 'Manage limit →',
    });
  }

  const order = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9));

  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    counts: {
      total: items.length,
      plans: pendingPlans.length,
      antidotes: proposedAntidotes.length,
      duplicates: dupResult.removedCount,
      orphanRepos: orphanRepos.length,
    },
    items,
    duplicateGroups: dupResult.groups,
    orphanRepos,
    splitProjects,
    proposedAntidotes,
    hygiene: {
      duplicatePairs: hygiene.duplicatePairs,
      duplicateCount: hygiene.duplicateCount,
      projects: hygiene.projects,
    },
  };
}

/**
 * Safely extract a concise shared memory entry from a repo's docs & manifest.
 * Never reads .env or secret files.
 */
function draftRepoIndex({ repoName, repoPath }) {
  if (!repoPath || !fs.existsSync(repoPath)) return null;
  const parts = [`Repository: ${repoName}`];

  const pkgPath = path.join(repoPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.description) parts.push(`Description: ${String(pkg.description).slice(0, 220)}`);
      const scripts = pkg.scripts ? Object.keys(pkg.scripts).slice(0, 10) : [];
      if (scripts.length) parts.push(`npm scripts: ${scripts.join(', ')}`);
      if (pkg.scripts && pkg.scripts.test) parts.push(`Test command: npm test`);
    } catch (_) { /* ignore malformed package.json */ }
  }

  const testFile = path.join(repoPath, '.arunachala-test');
  if (fs.existsSync(testFile)) {
    try {
      const cmd = fs.readFileSync(testFile, 'utf8').split(/\r?\n/)[0].trim();
      if (cmd) parts.push(`.arunachala-test: ${cmd.slice(0, 160)}`);
    } catch (_) { /* ignore */ }
  }

  try {
    const top = fs.readdirSync(repoPath)
      .filter((f) => !f.startsWith('.') && f !== 'node_modules' && f !== 'dist' && f !== 'build')
      .slice(0, 18);
    if (top.length) parts.push(`Top-level entries: ${top.join(', ')}`);
  } catch (_) { /* ignore */ }

  const readmePath = path.join(repoPath, 'README.md');
  if (fs.existsSync(readmePath)) {
    try {
      const excerpt = fs.readFileSync(readmePath, 'utf8').replace(/\r?\n+/g, ' ').trim().slice(0, 480);
      if (excerpt) parts.push(`README: ${excerpt}`);
    } catch (_) { /* ignore */ }
  }

  const agentsPath = path.join(repoPath, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    try {
      const excerpt = fs.readFileSync(agentsPath, 'utf8').replace(/\r?\n+/g, ' ').trim().slice(0, 320);
      if (excerpt) parts.push(`AGENTS.md: ${excerpt}`);
    } catch (_) { /* ignore */ }
  }

  return {
    title: `Repo Context: ${repoName}`,
    content: parts.join('\n').slice(0, 1400),
    category: 'architecture',
    projectId: repoName,
    tags: ['auto-indexed', 'repo-context'],
  };
}

module.exports = {
  computeDuplicateGroups,
  draftAntidoteForRun,
  findSplitProjects,
  buildActionInbox,
  draftRepoIndex,
};
