'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  computeDuplicateGroups,
  draftAntidoteForRun,
  findSplitProjects,
  buildActionInbox,
  draftRepoIndex,
} = require('./ops-insights');

test('computeDuplicateGroups keeps newest entry per near-duplicate cluster', () => {
  const entries = [
    { id: 'old', title: 'Sweep 1', content: 'Automated Mantis security sweep found no issues in server code.', projectId: 'app', createdAt: '2026-11-10T00:00:00Z' },
    { id: 'new', title: 'Sweep 2', content: 'Automated Mantis security sweep found no issues in server code.', projectId: 'app', createdAt: '2026-11-12T00:00:00Z' },
    { id: 'uniq', title: 'Auth note', content: 'Always verify HMAC signatures with timingSafeEqual.', projectId: 'app', createdAt: '2026-11-11T00:00:00Z' },
  ];
  const res = computeDuplicateGroups(entries);
  assert.equal(res.removedCount, 1);
  assert.deepEqual(res.kept.map((e) => e.id).sort(), ['new', 'uniq']);
  assert.equal(res.groups[0].keepId, 'new');
  assert.deepEqual(res.groups[0].dropIds, ['old']);
});

test('buildActionInbox surfaces pending plans, antidotes, duplicates, split names, orphan repos, and cap', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const inbox = buildActionInbox({
    now,
    runs: [
      { id: 'p1', kind: 'plan', status: 'done', task: 'Fix signup', repo: '/r/app', started_at: '2026-12-22T10:00:00Z' },
      { id: 'f1', status: 'failed', exit_code: 42, repo: '/r/app', trajectory_flags: ['error-loop'], started_at: '2026-12-22T11:00:00Z' },
    ],
    memories: [
      { id: 'm1', title: 'Note A', content: 'Same security sweep text repeated twice.', projectId: '01_demo', createdAt: '2026-12-20T00:00:00Z' },
      { id: 'm2', title: 'Note B', content: 'Same security sweep text repeated twice.', projectId: '01_demo', createdAt: '2026-12-21T00:00:00Z' },
      { id: 'm3', title: 'Other', content: 'Unrelated architecture guide.', projectId: 'demo', createdAt: '2026-12-21T00:00:00Z' },
    ],
    repos: [
      { name: 'demo', path: '/r/demo', exists: true },
      { name: 'empty-repo', path: '/r/empty-repo', exists: true },
    ],
    cap: { used: 18, cap: 20 },
  });
  assert.equal(inbox.ok, true);
  assert.equal(inbox.counts.plans, 1);
  assert.equal(inbox.counts.antidotes, 1);
  assert.equal(inbox.counts.duplicates, 1);
  assert.equal(inbox.counts.orphanRepos, 1);
  assert.deepEqual(findSplitProjects([
    { projectId: '01_demo' }, { projectId: 'demo' }, { projectId: 'global' },
  ]), [['01_demo', 'demo']]);
  assert.match(draftAntidoteForRun({ id: 'f1', repo: '/r/app', trajectory_flags: ['unverified-edit'] }).antidote, /test command/);
});

test('draftRepoIndex reads safe metadata files without touching secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-idx-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ description: 'Demo app', scripts: { test: 'node --test' } }));
  fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\nSimple service.');
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET=nope');
  const draft = draftRepoIndex({ repoName: 'demo-app', repoPath: dir });
  assert.equal(draft.projectId, 'demo-app');
  assert.match(draft.content, /Demo app/);
  assert.match(draft.content, /npm test/);
  assert.doesNotMatch(draft.content, /SECRET=nope/);
  fs.rmSync(dir, { recursive: true, force: true });
});
