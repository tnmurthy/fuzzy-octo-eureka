# Arunachala Operations Center (`fuzzy-octo-eureka`) — Product Requirements Document (PRD)

- **Project:** `fuzzy-octo-eureka` (Arunachala Operations Center)
- **Status:** Baseline Platform PRD (Wave 1 · ClickUp `cu-14zervz4u3c`)
- **Date:** 2026-12-27
- **Companion docs:** [`BRD.md`](BRD.md) · [`FRD.md`](FRD.md) · [`HLD.md`](HLD.md) · [`CLICKUP_PRD.md`](CLICKUP_PRD.md) · [`ONLINE_EVAL_GATE.md`](ONLINE_EVAL_GATE.md) · [`OPENCLAW_WIRING.md`](OPENCLAW_WIRING.md)

---

## 1. Product Overview

Arunachala Operations Center turns operator intent—whether submitted through GitHub Issues (`agent:ready`), ClickUp cards (`agent:ready`), the `/agents` Ask UI, or the 6-stage Kanban board—into isolated, eval-gated, cost-tracked agent runs with live telemetry and institutional memory.

## 2. Primary Personas & Core Surfaces

| Surface | Path | Persona | Core Jobs |
|---|---|---|---|
| Operations & Kanban | `/`, `/#kanban` | Owner / Scrum Master | View health telemetry, filter/sync ClickUp (`10` lists) + local/Supabase cards, move stages, create ClickUp/local tasks, trigger `hermes`/`auto` or `+ agent:ready` |
| Ask & Agent Threads | `/agents` | Operator / Teammate | Start plan/change/answer threads, review approval cards, steer/follow up running agents |
| Ops Console | `/agents/ops` | Admin | Inspect active/recent runs, logs, repo registry, preview tabs, caps, and teammate mode |
| Architecture Wiki | `/wiki` | Team / Architects | Interactive SVG Architecture Atlas, operating model, playbooks |
| Specs / Context / Costs / Evals | `/spec`, `/context`, `/costing`, `/invoicing`, `/evals` | PO / CFO / QA | Draft specs (`LangChain`), inspect team memory, track cost & score-per-$ by `trace_id`, SOW/margin estimation, review nightly/online evals |

## 3. Core User Stories

1. **Automated code delivery (GitHub):** As an operator, labeling a trusted issue `agent:ready` dispatches an isolated worktree run (`hermes` by default), scans commits for secrets, checks `eval-gate.js`, opens a PR, and optionally runs read-only review/fix rounds.
2. **Unified ClickUp Kanban & dispatch:** As an operator, I see ClickUp tasks, subtasks, priorities, and due dates from `Team Space` and `Drisyon_BOV` synced every 60 s as `cu-<id>` cards, can filter by source/list/priority/overdue, move statuses two-way, and ingest ClickUp Docs v3 into `drisyon-memory.json`.
3. **Safe OpenClaw coordination:** As `product-scrum` / non-code OpenClaw agents, I can read full ClickUp task context, post comments, and toggle allowlisted workflow tags via loopback `:8787` after Telegram approval—without holding `CLICKUP_API_TOKEN`.
4. **Local-first cost protection:** As an admin, paid runs stop at `DISPATCH_DAILY_PAID_RUNS`, `budget-guard.js` enforces optional token/USD limits, and `claude-limit.js` falls back to boxed `hermes` on usage limits.
5. **Memory & semantic recall:** As an operator or agent, memory searches rank by local `nomic-embed-text` embeddings and gracefully fall back to keywords when Ollama is unavailable.
6. **Quality & regression safety:** As an engineer, `NightlyEval` runs golden tasks overnight (`--judge` enabled by default) and `eval-gate.js` enforces tier-aware quality gates (`block`, `approval`, `flag`, `off`).

## 4. Non-Functional & Security Requirements

- **Auth & Access:** Cloudflare Access RS256 JWT verified on every tunnelled request (fails closed); static assets allow-listed via `static-policy.js`.
- **Host execution policy:** `hermes` runs Docker-boxed (`HOME=/tmp`, worktree-only mount); `claude`/`codex` run on host constrained by `POLLER_AUTHORS`, `teammate-mode.js`, `approval-mcp.js`, daily cap, and `secret-scan.js`.
- **Credential scrubbing:** `DISCORD_*`, `TELEGRAM_*`, `SLACK_*`, `WHATSAPP_*`, `SIGNAL_*`, `MATRIX_*`, and `CLICKUP_*` are removed from `dispatchEnv`.
- **Resilience:** `treekill: false` keeps detached agent runs alive across dashboard reloads; atomic JSON writes (`lib/json-store.js`) protect state files; `runs.jsonl` / `ai-calls.jsonl` serve as durable local outboxes.
- **Verification:** Registered suites via `npm test`, `npm run lint`, `npm run format:check`, and `npm run health`.

## 5. Non-Goals

- Public unauthenticated webhooks or direct exposure of OpenHands (`:3000`) / OpenClaw (`:18789`).
- Multi-organization commercial billing or external customer hosting.
- Storing raw secrets in git, docs, or agent prompts.

## 6. Acceptance Criteria (Platform Baseline)

- All 7 PM2 services (`ArunachalaDashboard`, `DrisyonDashboard`, `ArunachalaTelemetry`, `IssuePoller`, `ClickUpPoller`, `NightlyEval`, `CanvasGate`, `CloudflareTunnel` as configured in `ecosystem.config.js`) pass `npm run health` checks.
- Team (`:8787`) and Drisyon (`:8788`) enforce strict tenant separation (`:8788/api/clickup/*` returns `404`).
- ClickUp sync covers 10 default lists with priority/due-date/subtask fidelity and idempotent Docs v3 ingestion.
- Every functional requirement in [`FRD.md`](FRD.md) traces cleanly to code and registered unit tests.
