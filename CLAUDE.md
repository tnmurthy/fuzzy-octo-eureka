# CLAUDE.md — Arunachala Operations Center

Current, live facts for the **macOS Apple Silicon** stack. Historical Windows /
NSSM / pre-#29 notes are archived in
[docs/archive/CLAUDE-legacy-archive.md](docs/archive/CLAUDE-legacy-archive.md).

## Runtime: PM2 Supervision (Apple M5 Max, 18c, 36GB Unified RAM)

Manage all daemons via PM2 (**never `kill -9`**). Source of truth:
`ecosystem.config.js` (`pm2 start ecosystem.config.js && pm2 save`). Port map:
`infra/ports.json`.

| Service | Entry / Runtime | Port | Role |
|---|---|---|---|
| `ArunachalaDashboard` | `server.js` (PM2, `treekill: false`) | `8787` | Team portal (`https://team.mytestbed.tech`) |
| `DrisyonDashboard` | `server.js` (`.env.drisyon`, `treekill: false`) | `8788` | Drisyon portal (`https://drisyon.mytestbed.tech`) |
| `ArunachalaTelemetry` | `telemetry-daemon.js` (PM2) | — | Live CPU/GPU/TCP & port probe (verifies PID cmdline on lockfile reclaim) |
| `IssuePoller` | `orchestration/issue-poller.js` (PM2) | — | GitHub `agent:ready` issue queue → PR |
| `ClickUpPoller` | `orchestration/clickup-poller.js` (PM2) | — | ClickUp 10-list Kanban cache (`Team Space` + `Drisyon_BOV`, `cu-<id>`, subtasks/priorities/due dates) + `agent:ready` queue (`:8787` only) |
| `NightlyEval` | `scripts/eval-nightly.js` (PM2 cron 02:30) | — | Nightly golden evals (`--judge` on by default; `EVAL_NIGHTLY_JUDGE=off` disables) |
| `CanvasGate` | `canvas-gate.js` (PM2) | `3001` | Access JWT gate for `canvas.mytestbed.tech` → `:3000` |
| `CloudflareTunnel` | `cloudflared` (PM2) | — | Tunnel `d23b354e-...` ingress |
| `openhands-canvas` | Docker (`infra/docker/openhands.compose.yml`) | `3000` | OpenHands sandbox (`127.0.0.1` only; mounts Docker socket) |
| `campusgtm_meilisearch` | Docker (`campusgtm_signals/docker-compose.meilisearch.yml`) | `7700` | CampusGTM search (`127.0.0.1` only) |
| Ollama | Host app (`127.0.0.1:11434`) | `11434` | Local Metal GPU inference |
| OpenClaw | Host gateway (`telemetry.json` reports online) | `18789` | Local OpenClaw service |

- **Reboot recovery:** `~/Library/LaunchAgents/pm2.arunachala.plist` runs
  `pm2 resurrect` at **login** (not boot).
- **Reloading:** `npm run reload` reloads both dashboards (`treekill: false`
  keeps detached agent runs alive); `pm2 restart IssuePoller --update-env`
  reloads the poller.

## Orchestration & Control Plane

- **GitHub issue queue** (`orchestration/issue-poller.js`):
  - Poll every 60 s for `agent:ready` issues opened by `POLLER_AUTHORS`.
  - Default agent: `hermes` (local, free). Paid cap: `DISPATCH_DAILY_PAID_RUNS`
    (default `20`). Concurrency: `POLLER_MAX_CONCURRENT` (`2`).
  - When `USE_LANGGRAPH=true`, `lib/langgraph/issue-triage-graph.js` runs first
    and short-circuits unsafe issues to `agent:needs-confirm` before any LLM
    node runs.
  - **Online eval gate:** `POLLER_MIN_EVAL_SCORE` (default `60`, `0` disables)
    with tier-aware `gateDecision()` (`review`/read-only = shadow only;
    `edit`/`auto` follow `POLLER_EVAL_GATE_MODE=block|approval|flag|off`).
    `approval` files a deduped `eval_gate` review card via `approvals.js`
    (`POST /api/agents/approvals/gate-review`) under `agent:needs-confirm`.
    Review→fix retries carry `evalInfo` in `buildFixTask()`.
  - Every push is gated by `secret-scan.js` (`scanRange`).
- **Dispatch** (`orchestration/agent-dispatch.sh`):
  - Creates isolated git worktree `<repo>--<branch>`, logs START/END to
    `runs.jsonl` (including `trace_id`), enforces `loop-guard.js` (exit `42`)
    and `budget-guard.js` (exit `43`, opt-in `AGENT_MAX_TOKENS` /
    `AGENT_MAX_COST_USD` / `AGENT_HARD_SOFT_BUDGET`), traps `SIGTERM`, saves
    `<runId>.checkpoint.json` on interruption (auto-reinjected by
    `agents-api.js`), and runs `eval-gate.js` on finish.
  - `stream-log.js` captures plain-text Hermes `Session: local-<hex>` headers
    immediately so interrupted Hermes runs resume cleanly via `followup.js`.
  - `LOCAL_MODEL_LOCK` serializes `run_hermes` calls against Ollama.
  - `SOFT_BUDGET_SECONDS` (default 80% of `LOCAL_TIMEOUT`) logs a soft-budget
    warning before hard timeout.
  - `claude-limit.js` falls back to free boxed Hermes on Claude usage limits.
  - Agent runs never inherit messaging-bot or ClickUp credentials (`DISCORD_*`,
    `TELEGRAM_*`, `SLACK_*`, `CLICKUP_*`, ...).
- **LangChain / LangGraph layer** (`lib/langchain/`, `lib/langgraph/`):
  - Feature flags: `USE_LANGCHAIN`, `USE_LANGGRAPH` (both `true` in `.env`,
    default `false` in code).
  - Local models created via `createChatOllama()` (`maxRetries: 0`,
    `AbortSignal.timeout()`, `ai-ledger-callback.js`, no remote tracing).
  - **Two distinct routers:**
    - `orchestration/model-router.js` — task difficulty → agent tier.
    - `lib/langchain/model-router.js` — in-process Ollama residency & fallback.
      Pins `gemma4:12b` (primary), `gemma3:4b` (fast), and
      `nomic-embed-text` (`keepAlive: '30m'`); cold fallbacks use `'0'`.
  - `POST /api/dev/loop` exposes `lib/langgraph/dev-loop-graph.js` behind
    `USE_LANGGRAPH=true` with `NodeSqliteSaver` checkpointing in the unified
    `logs/langgraph-state.db` and `eval-gate.js`.
- **Unified `trace_id` & score-per-$:** Propagated from `issue-poller.js` →
  `dispatch` → `AGENT_TRACE_ID` → `runs.jsonl`, `<runId>.eval.json`,
  `claude-usage.mjs`, `hermes-usage.mjs` (free `ollama` entries), and
  `ai-calls.jsonl`; joined by `efficiencyByTrace()` in `GET /api/costs`.

## Security, Auth & Host Execution Trust Policy

- **Origin auth** (`access-auth.js`): Cloudflare Access RS256 JWT verified on
  every tunnelled request (fails closed). Localhost requests skip outer Access
  auth. `identity.js` uses Access email over shared password sessions; ReBAC
  actor is portal-scoped (`user:sriad` / `user:drisyon`).
- **Tenant isolation** (`memory-engine.js`): `STRICT_TENANT_ISOLATION` defaults
  to **fail-closed (`true`)** unless explicitly set to `'false'`. Cross-tenant
  `tenant=*` reads on `/api/memory/search` require `isAdmin(req)`.
- **Static files** (`static-policy.js`): allow-list only; `.env*`, `logs/`,
  state JSON, and server sources return 404.
- **Teammate run mode** (`teammate-mode.js`): `sandbox` (default), `readonly`,
  `claude`, or `off`, enforced inside `spawnAgentDispatch`.
- **Host execution trust policy:**
  - `hermes` runs **boxed in Docker** (`orchestration/hermes-agent-config.yaml`,
    `HOME=/tmp`, worktree-only mount).
  - `claude` / `codex` run **on the host** (not Docker-boxed) because they
    rely on host CLI logins/worktrees. They are constrained by
    `POLLER_AUTHORS`, `teammate-mode.js`, `approval-mcp.js` (read-only lock on
    reviews), `DISPATCH_DAILY_PAID_RUNS`, and `secret-scan.js` before push.
- **OpenHands caveat:** Sandbox containers publish ports on all Docker VM
  interfaces; never proxy OpenHands directly without `CanvasGate`.

## Key Surfaces & Data Stores

- **Dashboards:** `/agents` (`ask.html`), `/agents/ops` (`agents.html`),
  `/wiki` (`wiki.html` — interactive SVG Architecture Atlas; `/architecture`
  redirects `302` to `/wiki#sec-atlas`), `/spec`, `/context`, `/costing`,
  `/invoicing`, `/evals`.
- **Shared state helper:** `lib/json-store.js` (`readJson`, `writeJsonAtomic`)
  used across `approvals.js`, `agent-queue.js`, `cohort-candidates.js`, and
  `run-recap.js`.
- **Memory & sync:** `drisyon-memory.json` (4-tier local) + optional
  `team-store/` Supabase sync (`arunachala_*` tables, owner rows default
  `private`, never use `service_role` key).
- **Specialists:** 268 personas in `specialists/catalog.json` (SHA-256 pinned,
  sync with `node scripts/sync-specialists.js <clone>`).

## Commands & Verification

```bash
npm test                        # Node test runner across registered suites
npm run lint                    # ESLint
npm run format:check            # Prettier check
npm run health                  # Live probe + PM2 restart check + port registry
npm run reload                  # pm2 reload ArunachalaDashboard DrisyonDashboard
pm2 restart IssuePoller --update-env
```

See `.agents/skills/langchain-arunachala/SKILL.md` for LangChain/LangGraph
coding rules and verified `@langchain/core` v1.5+ gotchas.
