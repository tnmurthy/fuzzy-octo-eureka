// openclaw-roster.js - Shared OpenClaw Scrum Master & active team roster
// Single source of truth for team.mytestbed.tech (/team org chart & Team Chat).
// Mirrors ~/.openclaw/workspaces/product-scrum/kanban-scrum.mjs RECOMMENDED_ROSTER.
(function (root) {
  'use strict';

  const ROSTER = {
    model: 'openai/gpt-5.6-luna',
    fallbacks: ['openai/gpt-6-luna', 'ollama/gemma4:12b'],
    cadence: 'Every 3h (09:00–21:00 IST)',
    approvalChannel: 'Telegram (approve all | approve 1,3 | skip 2)',
    watchedRepos: ['tnmurthy/fuzzy-octo-eureka', 'tnmurthy/c2c'],
    codePipeline: 'GitHub issue labeled agent:ready → IssuePoller → /api/dispatch/run (isolated worktree + eval gate)',
    scrumMaster: {
      id: 'product-scrum',
      nodeId: 'scrum',
      icon: '📋',
      name: 'Fuzzy Scrum Master',
      role: 'Reviews live Kanban every 3h, proposes card moves & OpenClaw team assignments on Telegram before acting.',
      pod: 'deals',
      model: 'openai/gpt-5.6-luna',
      tier: 'copilot',
    },
    agents: [
      {
        id: 'bug-hunter',
        icon: '🐞',
        name: 'Bug Hunter',
        pod: 'trust',
        role: 'Diagnose stale runs, crash loops, failing checks, and log anomalies',
      },
      {
        id: 'code-reviewer',
        icon: '🔍',
        name: 'Code Reviewer',
        pod: 'trust',
        role: 'Review PR diffs, regressions, and correctness risks',
      },
      {
        id: 'security-hardener',
        icon: '🔒',
        name: 'Security Hardener',
        pod: 'trust',
        role: 'Audit secrets, OAuth/MCP connectors, permissions, and RLS',
      },
      {
        id: 'overnight-coder',
        icon: '🌙',
        name: 'Overnight Coder',
        pod: 'engine',
        role: 'Draft implementation patches, scripts, and refactors',
      },
      {
        id: 'qa',
        icon: '🧪',
        name: 'QA Specialist',
        pod: 'trust',
        role: 'Design test checklists, edge cases, and E2E verification',
      },
      {
        id: 'dashboard-builder',
        icon: '📊',
        name: 'Dashboard Builder',
        pod: 'engine',
        role: 'Improve Kanban, telemetry, and dashboard UI flows',
      },
      {
        id: 'sql-assistant',
        icon: '🗄️',
        name: 'SQL Assistant',
        pod: 'engine',
        role: 'Review Supabase schemas, migrations, and queries',
      },
      {
        id: 'product-manager',
        icon: '🧭',
        name: 'Product Manager',
        pod: 'deals',
        role: 'Prioritize intake items and break work into crisp specs',
      },
      {
        id: 'release-notes',
        icon: '📣',
        name: 'Release Notes',
        pod: 'deals',
        role: 'Summarize shipped PRs, status updates, and changelogs',
      },
      {
        id: 'research',
        icon: '📚',
        name: 'Research Analyst',
        pod: 'deals',
        role: 'Check upstream docs, dependencies, and tool options',
      },
    ],
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ROSTER;
  } else {
    root.OPENCLAW_SCRUM_ROSTER = ROSTER;
  }
})(typeof window !== 'undefined' ? window : globalThis);
