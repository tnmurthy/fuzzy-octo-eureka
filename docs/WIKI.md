# 📚 Agency Knowledge Wiki — Team Arunachala & Drisyon AI Operations

**Unified Operations Manual & Engineering Playbook**  
**Host Machine:** Apple Silicon Mac Studio (Apple M5 Max, 18 cores, 36.0 GB Unified RAM, Metal Assist Enabled)  
**Last Updated:** November 2026

---

## 🔑 1. Portal Credentials & Ingress Endpoints

The stack runs two concurrent isolated dashboard instances under PM2 on the host machine:

| Portal | Local URL | Public URL (Cloudflare) | Username | Password | Designated Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Team Arunachala** | `http://localhost:8787` | `https://team.mytestbed.tech` | `sriad` | `AUTH_PASSWORD` (secrets file) | **Operator Control**: Primary workstation for strategy, agent dispatch, and team task tracking. |
| **Drisyon AI** | `http://localhost:8788` | `https://drisyon.mytestbed.tech` | `drisyon` | `AUTH_PASSWORD` (`.env.drisyon` / secrets file) | **Autonomous Agency**: Multi-tenant client workspace, isolated memory boundaries, zero-credential IaC. |

> **💡 Multi-Hop Security:**  
> Both web portals authenticate via signed HMAC-SHA256 session cookies (valid for 7 days with sliding expiration). Localhost connections bypass outer auth, while public requests through Cloudflare Tunnels enforce authenticated session validation.

---

## 🧭 2. Agent Hierarchy & Personas

All human directives enter through the **Main Agent (🧭 Arunachala Ramana)**, who decomposes instructions and delegates work across specialized personas, revenue engines, and runners:

### Personas & Subagents
1. **🧭 Arunachala Ramana (Main Agent & PO)**
   - **Persona:** Calm, strategic, practical, precise.
   - **Responsibility:** High-level system strategy, backlog prioritization, gating decisions, subagent orchestration, and human operator communication.
   - **Model:** `gemma3:4b` (128k context) via local Ollama Metal acceleration.
2. **💰 Revenue & Deals Lead (`bizdev`)**
   - **Responsibility:** Client RFP evaluation, Statement of Work (SOW) drafting, project milestone pricing, and client onboarding into isolated tenant partitions.
   - **Model:** `gemma3:4b` (128k context).
3. **📢 DevRel & Growth Marketing (`marketing`)**
   - **Responsibility:** Translating engineering wins into public thought leadership, technical case studies, and driving inbound developer leads across Nostr, X, and LinkedIn.
   - **Model:** `gemma3:4b`.
4. **💻 Tech Lead & Architect (`tech`)**
   - **Responsibility:** System architectures, code implementation, surgical refactors, AST diff analysis, and debugging.
   - **Model:** `qwen2.5-coder:3b` (32k context, tool calling enabled).
   - **Tools:** `view_file`, `replace_file_content`, `grep_search`, `find_by_name`.
5. **🧪 QA Lead & Verification (`qa`)**
   - **Responsibility:** Pre-commit checks, automated unit test execution, regression suites, lint sweeps (Enforces DEC-005: Evidence Over Assertion).
   - **Model:** `qwen2.5-coder:3b`.
   - **Tools:** `run_command (npm test)`, `view_file`, `test_evaluator`.
6. **🛡️ AppSec Specialist (`sec` / Google Mantis)**
   - **Responsibility:** Autonomous vulnerability scanning, CVE reproduction, ReBAC access boundary auditing, zero-dependency validation.
   - **Model:** `qwen2.5-coder:3b` + Google Mantis (19 AppSec skills).
   - **Tools:** `mantis_scan`, `cve_reproduce`, `rebac_verify`, `audit_inspect`.
7. **📊 AI Unit Economics Controller (`cfo`)**
   - **Responsibility:** Auditing token consumption, tracking local-first compute vs frontier API spend, and ensuring every client project maintains 80-90% gross profit margins.
   - **Model:** `gemma3:4b`.
8. **🛠️ DevOps & Infrastructure (`infra`)**
   - **Responsibility:** Container lifecycle, Ollama Metal GPU mappings, PM2 process supervision, and Cloudflare tunnels.
   - **Model:** `gemma3:4b`.
   - **Tools:** `docker-compose`, `cloudflared`, `pm2`, `bash / zsh`.
9. **📝 Doc Scribe (`doc`)**
   - **Responsibility:** Project memory maintenance, changelog logs, task completion tracking, and keeping daily diary files up to date.
   - **Model:** `gemma3:4b`.
10. **🐍 Hermes Local Reasoning Runner (`hermes`)**
    - **Responsibility:** Autonomous local reasoning loops running directly on local Ollama weights with zero API cost.
    - **Model:** `gemma3:4b` / `qwen2.5-coder:3b`.
11. **👐 OpenHands Canvas Sandbox (`openhands`)**
    - **Responsibility:** Containerized full-stack development sandbox with interactive web canvas on Port 3000.
    - **Access URL:** `http://127.0.0.1:3000/`

---

## 💬 2b. How to Talk to the Team & Monitor Operations

### 1. Direct Communicator (`/` → Agents Board)
In the **👥 Agents Board** tab, select any persona card to start an interactive discussion. Prompts are processed locally on the **Apple Silicon Metal GPU** via `/api/agent/chat` (backed by `gemma3:4b` with zero cloud token cost):
* **🧭 Product Owner (`po`):** `"Review our current sprint progress and prioritize the top 3 backlog tasks for client sign-off."`
* **💼 Revenue Lead (`bizdev`):** `"Draft an enterprise statement of work for an AppSec audit and continuous PM2 monitoring retainer."`
* **📢 Growth Marketing (`marketing`):** `"Compose a technical case study on how we achieved 99.8% gross margins using local Apple Silicon Metal GPU."`
* **📊 Unit Economics (`cfo`):** `"Audit our ai-calls.jsonl ledger for today and verify our gross margin on the latest deliverable."`
* **💻 Tech Lead (`tech`):** `"Refactor the session authentication middleware to validate HMAC tokens across both domains."`
* **🧪 QA Lead (`qa`):** `"Run the full regression test suite (npm test) and verify zero regressions before commit."`
* **🛡️ Mantis Lead (`sec`):** `"Execute a 19-skill security scan against server.js and report any ReBAC authorization bypasses."`
* **🛠️ DevOps Lead (`infra`):** `"Inspect PM2 process health, check memory usage, and confirm cloudflared tunnel uptime."`

### 2. Quick Dispatch (Autonomous Git Worktrees)
In the **🧭 Agent Runs** tab, use the Quick Dispatch form to assign real engineering work to autonomous runners (`mantis`, `auto`, `claude`, `codex`, `hermes`):
* **Isolated Worktrees:** Every job runs in an isolated worktree (for issue-queue runs `agent/issue-<n>-<timestamp>`) so uncommitted work is protected.
* **Automated Regression Gate (`auto`):** Runs local models first; escalates to Claude Sonnet only if local unit tests fail.
* **Live Terminal Streaming:** Click any active run to tail its execution stdout/stderr in real time.

### 3. Full Observability & Monitoring Matrix
| Operational Layer | Ingress / Endpoint | What to Inspect |
| :--- | :--- | :--- |
| **📌 Kanban Board** | `/` (Tab: Kanban) | Real-time task board synced bi-directionally with `TASKS.md`. |
| **👐 OpenHands Canvas** | `127.0.0.1:3000` (via `canvas.mytestbed.tech`) | Visual coding sandbox, interactive terminal, and browser preview. |
| **🗂️ Team Org Chart** | [`/team.html`](/team.html) | 5-Tier hierarchy + Tier 3c OpenClaw active team (Scrum Master `product-scrum` + 10 verified agents on `openai/gpt-5.6-luna`, Telegram approval-gated). |
| **🛡️ Patrol Watchdog** | [`/api/patrol/status`](/api/patrol/status) | PM2 Process #7 running 6h Mantis AppSec sweeps and Mon 09:00 IST digests. |
| **💼 Client Portal** | [`/invoicing.html`](/invoicing.html) | Cryptographic milestone audit hashes (`SHA256:...`) and printable PDF invoices. |
| **💰 Costing Portal** | [`/costing.html`](/costing.html) | M5 Max power draw (~68W), token ledger, and interactive margin calculator. |

### 4. Interactive Micro-Tooltips
Hover over any sidebar button, metric tile, agent card, or status dot in the Operations Center to view its underlying port, runtime model, or command shortcut.

---

## 🔀 2b2. End-to-End Data Flow — How a User Query Reaches an Agent

Every task submitted from the dashboard or the CLI travels the same path. It is tagged with **who asked** (`AGENT_BY`) and **which portal** (`AGENT_PORTAL` = `team` | `drisyon`), dispatched by `orchestration/agent-dispatch.sh` into an isolated git worktree, and recorded in the shared `runs.jsonl` ledger. Each dashboard then reads back *only* its own portal's runs via `portal-scope.js` — a Drisyon teammate never sees the team's work, and vice versa.

### 1. The Path (Query → Agent → Run → Dashboard)

```
================= USER QUERY  ->  AGENT  ->  RUN  ->  DASHBOARD =================

 [USER]  submits a task
  carries: prompt-file (task) | AGENT_BY = who asked | AGENT_PORTAL = team|drisyon
           AGENT_LEVEL = review|edit | agent = auto|claude|codex|agy|hermes
        |
        v
 +----------------------------------------------------------------+
 |  ENTRY   (a) Dashboard "Agent Runs" tab   (b) CLI on the box    |
 |     team.mytestbed.tech:8787     bash agent-dispatch.sh ...     |
 |     drisyon.mytestbed.tech:8788                                    |
 +----------------------------------------------------------------+
        |  public path
        v
 +----------------------------------------------------------------+
 |  GATEWAY                                                        |
 |  team.mytestbed.tech  -> Cloudflare Access SSO -> :8787         |
 |  drisyon.mytestbed.tech -> /login (no CF Access yet, P0.2)      |
 |  local: 127.0.0.1:8787 / :8788 (bypasses the gate)             |
 +----------------------------------------------------------------+
        |
        v
 +----------------------------------------------------------------+
 |  DASHBOARD  (server.js, one proc per portal, PORT=8787/8788)   |
 |  read runs:  scopedReader(readAllRuns, PORTAL)  [portal-scope]  |
 |  on submit:  spawn agent-dispatch.sh L1448 / execFile L1790      |
 +----------------------------------------------------------------+
        |
        v
 +----------------------------------------------------------------+
 |  ORCHESTRATOR  (orchestration/agent-dispatch.sh)               |
 |  1  write START -> runs.jsonl {id, agent, by, portal, task}    |
 |  2  git worktree add  <repo>--<branch>      (isolation)         |
 |  3  run_timeout <limit> <agent>            (time-boxed)         |
 |  4  non-zero exit -> fallback chain (below)                     |
 |  5  write END   -> runs.jsonl {status, exit_code, duration_s}  |
 +----------------------------------------------------------------+
        |
        v
 +----------------------------------------------------------------+
 |  AGENT ROUTING  (case ~L218)                                    |
 |  codex   -> run_codex  -> lean CODEX_HOME -> Ollama qwen3.8:27b |
 |  agy     -> run_agy -> opencode  --fail--> agy_fallback->hermes |
 |  claude  -> run_claude (frontier) --fail--> claude_fallback->hm |
 |  mantis / openhands(:3000) / hermes / noop / auto               |
 |  side: approval-mcp.js (claude approvals) | agent-handoff.js    |
 +----------------------------------------------------------------+
        |
        v
 +----------------------------------------------------------------+
 |  MODELS  (all local, this Mac Studio)                           |
 |  Ollama 127.0.0.1:11434 : qwen3.8:27b | gemma3:4b | qwen2.5    |
 +----------------------------------------------------------------+
        |
        v
 +----------------------------------------------------------------+
 |  STORE  runs.jsonl (shared) | *.<portal>.json | <run-id>.log    |
 +----------------------------------------------------------------+
        |
        v
 +----------------------------------------------------------------+
 |  READ-BACK  scopedReader filters by PORTAL:                     |
 |  team sees team only | drisyon sees drisyon only  (isolated)   |
 +----------------------------------------------------------------+
```

### 2. Agent Routing & Fallback Chain
- **codex** (architect) — `run_codex` routes to **Ollama qwen3.8:27b** via a lean `CODEX_HOME` (avoids the ~291k-token prompt overflow).
- **agy** — `run_agy` → opencode; on non-zero exit, `agy_fallback` → hermes/Ollama.
- **claude** (frontier) — `run_claude`; on non-zero exit, `claude_fallback` → hermes/Ollama.
- **mantis / openhands / hermes / noop / auto** — direct runners; `auto` runs local-first and escalates on test failure.
- Side channels: `approval-mcp.js` (headless claude approvals), `agent-handoff.js` (fail → package a handoff packet for a frontier model).

### 3. Portal Isolation (P0.6)
- Runs are tagged `portal=team|drisyon`; `scopedReader(readAllRuns, PORTAL)` returns only that portal's runs.
- Per-portal state files: `*.drisyon.json` (the team portal keeps the original names).
- Gate: `team.mytestbed.tech` has a Cloudflare Access SSO app; `drisyon.mytestbed.tech` (P0.2) has none yet, so agents stay off its tunnelled path until `ACCESS_AUD` is set.

## 🛡️ 2b3. Harness Coverage — The 8 Components of a Reliable Agent
> Framing after Krish Naik's "What is Harness Engineering?": **Agent = LLM + Harness** — a better harness beats a better model. This maps the video's 8 components onto the live files in this repo (verified on this branch) and flags where the harness is still thin. Mirrors `wiki.html` `#sec-harness`.

| # | Component | Status | Where in the repo (verified) |
|---|-----------|--------|------------------------------|
| 1 | Execution loop | STRONG | `agent-dispatch.sh`, `run-control.js`, `runs.jsonl`, `budget-guard.js` (exit `43`); `auto`→hermes + `claude-limit.js` fallback |
| 2 | Context management | GOOD | context compaction, Headroom `:8787/v1`, on-demand skills, `portal-scope.js` |
| 3 | Tools & skills | STRONG | skills + `specialists/catalog.json` (268), `tool_search`, MCP |
| 4 | Sandbox / env | GOOD | hermes boxed in Docker (#46), git worktrees, `static-policy.js`, `secret-scan.js`; host execution trust policy documented in `CLAUDE.md` |
| 5 | Memory / checkpoint | STRONG | second-brain, `session_search`, `followup.js`, `precompact-preserver.js` (`<runId>.checkpoint.json` auto-saved & re-injected), `stream-log.js` live Hermes `Session: local-*` capture |
| 6 | Eval / feedback | STRONG | `orchestration/eval-gate.js` (`gateDecision` tier-aware gating, `approvals.js` review cards), `evals/eval-runner.js` + `lib/langchain/eval-judge.js` (auto-enabled in `NightlyEval`), CI grader gate, `trajectory-eval.js` |
| 7 | Safety / security | STRONG | prompt-injection fix + `evals/injection`, FR-CHAT-07 guardrail, `rebac-engine.js`, `access-auth.js` (fails closed), audit logs |
| 8 | Observability / cost | STRONG | `telemetry-daemon.js`, `ai-calls.jsonl` (`trace_id` parity via `claude-usage.mjs` + `hermes-usage.mjs`), `efficiencyByTrace()` score-per-$ in `/api/costs`, `budget-guard.js` |

**8 / 8 strong or good.** All harness gaps from the initial audit are now closed (with host execution policy documented for `claude`/`codex` in `CLAUDE.md`).

**Gaps & priority fixes (resolved):**
- [x] **6 — Gate live runs with evals.** Closed via `orchestration/eval-gate.js` (`gateDecision` tier-aware gating), `approvals.js` review cards (`POLLER_EVAL_GATE_MODE=approval|flag|block`), and CI golden-task grader validation in `.github/workflows/ci.yml`.
- [x] **1 / 8 — Per-run time + token budget.** Closed via `orchestration/budget-guard.js` (exit `43`, opt-in `AGENT_MAX_TOKENS` / `AGENT_MAX_COST_USD` / `AGENT_HARD_SOFT_BUDGET`) + automatic `<runId>.checkpoint.json` save/re-inject via `precompact-preserver.js` and `followup.js`.
- [x] **5 — Hermes checkpoint / resume.** Closed via `extractSessionIdFromLine()` in `orchestration/stream-log.js`, persisting plain-text `Session: local-<hex>` headers immediately so interrupted Hermes runs resume cleanly.
- [x] **4 — Unify sandboxing.** Closed by documenting the host execution trust policy for `claude`/`codex` in `CLAUDE.md` while keeping Hermes boxed in Docker.

**Grounding:** every file above was verified present on this branch (audit trail in daily memory + `LESSONS.md`). Design doc for fix #1: `docs/ONLINE_EVAL_GATE.md`.

## 🏛️ 2c. Strategic Restructure Advisory: 2026 Agentic Operating Model & Decision Rights
*(Grounded in McKinsey, BCG, Bain, and Deloitte Enterprise AI Frameworks)*

### Why Legacy Agile & 3-Column Boards Fail in AI Agencies
Traditional software consulting pyramids (Senior Partner $\rightarrow$ Manager $\rightarrow$ Senior Dev $\rightarrow$ Junior Dev) and passive 3-column Kanban boards (`Backlog`, `In Progress`, `Done`) were designed for **human-paced coordination**:
1. **The Latency Trap:** When autonomous agents execute multi-step code generation in seconds, human middle-management handoffs introduce 90%+ idle time waste.
2. **The "In Progress" Black Box:** A binary "In Progress" column conceals whether code is being generated, actively evaluated against unit tests, scanned for AppSec vulnerabilities, or awaiting human approval.
3. **Agent Drift vs. Review Queue Bottlenecks:** Without explicit **Decision Rights**, teams either suffer from severe human review fatigue (operators micromanaging minor lint fixes) or risky autonomy drift (agents merging untested code directly to main).

### Enterprise Solution: Outcome Pods & 6-Stage Autonomous Pipeline
To maximize the asymmetric margin advantage of local Apple Silicon compute while maintaining enterprise-grade safety, Team Arunachala & Drisyon AI operate under a **Cross-Functional Outcome Pod Model**:

#### 1. The 3 Cross-Functional Outcome Pods:
* **Pod A: Commercial & Deal Structuring (`bizdev` + `cfo` + `marketing`):** Owns client RFPs, Statement of Work (SOW) drafting, margin enforcement (targeting $\ge 85\%$), and proof-of-work case study distribution.
* **Pod B: Core Architecture & Build (`tech` + `doc` + `infra`):** Owns AST refactors, zero-cloud local reasoning loops, institutional vector memory clustering, and PM2/Metal compute health.
* **Pod C: Verification, Trust & Compliance (`sec` / Mantis + `qa`):** Owns ReBAC access boundaries, 19-skill automated vulnerability sweeps, and continuous regression test verification.

#### 2. The 6-Stage Autonomous Delivery Pipeline:
```
[1. Intake & Triage]  --> [2. Scope & FinOps] --> [3. Autonomous Execution]
    (Autonomous)              (Co-Pilot)               (Autonomous Agents)
         |                         |                            |
         v                         v                            v
[4. Evals & AppSec]    --> [5. Sovereign HITL] --> [6. Delivered & Invoiced]
    (Autonomous Evals)         (Human Veto Gate)         (Autonomous Settlement)
```

#### 3. Explicit Decision Rights Matrix:
* **🟢 Autonomous (Agent-Led):** Reversible, low-risk actions executed without human delay (e.g., test fixing, AST linting, documentation sync, initial Mantis scan).
* **🟡 Shared / Consultative (Co-Pilot):** Strategic technical trade-offs (e.g., library replacements, architectural patterns, SOW pricing estimates).
* **🔴 Sovereign (Human-Exclusive Gate):** High-stakes, legally or financially binding actions (e.g., merging git worktrees to `main`, releasing client deliverables, authorizing invoices, granting security waivers).

---

## 💼 3. Agency Business Model & Unit Economics

Drisyon AI operates on an **asymmetric margin model**: by executing code generation, refactoring, and test sweeps locally on the **Apple Silicon M5 Max Metal GPU**, delivery cost is virtually zero, generating **85–95% gross profit margins** on software deliverables.

### Revenue Streams
1. **Fixed-Scope Autonomous Sprints ($5,000 – $15,000):** Turnkey delivery of APIs, auth layers, or refactors within 7–14 days.
2. **Dedicated Autonomous Engineering Pod ($8,000/mo retainer):** Continuous sprint cycles with Tech Lead, QA, and Mantis AppSec dedicated to a client repo.
3. **Autonomous AppSec Audit Badge ($3,500/audit):** Comprehensive 19-skill Google Mantis security scan + reproducible exploit diffs + verification certificate.

### The Asymmetric Margin Advantage
| Cost Factor | Cloud-Only Agency | Drisyon AI Mesh (Local-First) |
| :--- | :--- | :--- |
| **Dev Iteration Spend** | $500 – $2,000/sprint (OpenAI/Anthropic) | **$0.00** (Apple M5 Max Metal GPU) |
| **Compute & Power Draw** | $2,450/mo (Cloud A100 GPU rental) | **$7.34/mo** continuous power (68W active) |
| **Escalation Tokens** | 100% of all turns billed | < 8% (Only on test regression failure) |
| **Gross Profit Margin** | 50% – 65% | **88% – 99.8%** |

> 📊 **Dedicated Costing Portal:** Access `/costing` or [`costing.html`](/costing.html) for interactive client ROI simulators, Apple Silicon M5 Max compute/power breakdowns, and real-time ledger telemetry.
> 💼 **Client Deliverable & Invoicing Portal:** Access `/invoicing` or `/portal` ([`invoicing.html`](/invoicing.html)) for verified milestone acceptance records, Mantis AppSec certificates, and printable commercial invoice receipts.

### 🔄 The $10,000 Project Delivery Lifecycle
```
Client Brief Ingestion (bizdev)
       ▼
Human Approval & 50% Deposit ($5,000)
       ▼
Tenant Memory Partitioning (onboard)
       ▼
Local-First Development (tech on M5 Max)
       ▼
Evidence Verification (qa + Mantis DEC-005)
       ▼
Interactive Preview (OpenHands Canvas :3000)
       ▼
Final Git Bundle & Remaining 50% Payment ($5,000)
       ▼
Margin Audit (cfo: ~99.7% delivery margin)
```

---

## 🎯 4. Task Routing & Delegation Matrix

| Target Agent | Task Category | Example Operator Prompt | Expected Output / Artifact |
| :--- | :--- | :--- | :--- |
| **🧭 Arunachala (PO)** | Architecture & Strategy | `"Analyze trade-offs between Redis vs in-memory Map for session caching on Apple Silicon M5 Max."` | Technical ADR with performance benchmarks. |
| **💰 BizDev Lead (`bizdev`)** | Client RFP & SOW Scoping | `"Analyze client requirements for an enterprise ReBAC auth system and generate a 14-day milestone SOW."` | Structured Statement of Work (SOW) + milestone budget estimate. |
| **📢 Growth & DevRel (`marketing`)** | Proof-of-Work Distribution | `"Draft an architectural teardown of our Apple Silicon M5 Max Metal GPU acceleration for Nostr and Twitter."` | Technical blog post + multi-thread social broadcast bundle. |
| **💻 Tech Lead (`tech`)** | Feature Implementation | `"Implement sliding session cookie expiration in auth.js with HMAC-SHA256 signatures."` | Clean code diff + updated helper functions with zero external dependencies. |
| **🧪 QA Lead (`qa`)** | Test & Verification | `"Run the full unit test suite and verify that all edge cases for expired tokens fail closed."` | Evidence log showing `ℹ pass 59 ℹ fail 0` (Invariant DEC-005 compliant). |
| **🛡️ AppSec (Mantis)** | Security & Access Audit | `"Audit all /api endpoints for ReBAC authorization and test for tenant memory isolation leaks."` | Vulnerability scan report + reproduction script + verified remediation diff. |
| **📊 Finance Controller (`cfo`)** | Margin & Unit Economics | `"Audit token consumption for client project alpha and calculate gross profit margin vs invoice amount."` | Profitability ledger showing token burn vs revenue (target: > 85% gross margin). |
| **🛠️ DevOps (`infra`)** | Process & Ingress Ops | `"Check PM2 process health, verify Ollama Metal latency, and ensure Cloudflare tunnel routes both domains."` | PM2 status dump + latency histogram + tunnel ingress table. |
| **👐 OpenHands** | Visual UI / Sandboxed Build | `"Build an interactive telemetry widget in the Canvas sandbox and preview on port 3000."` | Live preview in OpenHands Canvas + exportable frontend bundle. |
| **📋 ClickUp Bridge (`ClickUpPoller`)** | External Task & Doc Sync (`:8787`) | Tag a ClickUp task `agent:ready` (or call `/api/clickup/tasks/cu-<id>/tag` after Telegram approval) | Two-way status sync across 10 lists (`Team Space` + `Drisyon_BOV`, with priorities, due dates, subtasks), Kanban filters/badges, isolated dispatch, comment writeback, and Docs v3 → memory sync. |

---

## 🧠 5. 4-Tier Cognitive Memory & Shared Tables

Institutional memory is preserved across reboots and agent runs through a multi-tiered memory architecture:

| Tier | Scope & Persistence | Storage Mechanism | Example Content |
| :--- | :--- | :--- | :--- |
| **Tier 1: Working** | Ephemeral (single session) | In-memory Map buffer | Active terminal inputs, temporary tool outputs, recent bash commands. |
| **Tier 2: Episodic & Semantic** | Permanent, Vectorized | `drisyon-memory.json` + `arunachala_memory` | Technical solutions, API behavior notes, ClickUp Docs v3 (`POST /api/clickup/docs/sync`, deduped by `sourceRef`), architectural patterns indexed by `nomic-embed-text`. |
| **Tier 3: Procedural Invariants** | Immutable Rules | Enforced in `memory-engine.js` | DEC-001 (Zero prod credentials), DEC-005 (Evidence over assertion). |
| **Tier 4: Operator Alignment** | Permanent Log | Disk (`drisyon-memory.json`) | Operator directives ingested through `POST /api/team/dispatch`. |

### Shared Context Memory Schema
```json
{
  "tenantId": "tenant:drisyon_core",
  "projectId": "auth_system",
  "category": "architecture_decision",
  "title": "Sliding Session Cookie Expiry",
  "content": "Session cookies expire in 7 days; use /api/auth/me to refresh expiration. HttpOnly and SameSite=Lax.",
  "tags": ["auth", "cookies", "security"]
}
```

---

## 💻 6. AI Developers Playbook

### Storing Knowledge via REST API
```bash
curl -X POST http://127.0.0.1:8787/api/memory/store \
  -H "Content-Type: application/json" \
  -d '{
    "tenantId": "tenant:drisyon_core",
    "projectId": "auth_system",
    "category": "architecture_decision",
    "title": "Sliding Session Cookie Expiry",
    "content": "Session cookies expire in 7 days; use /api/auth/me to refresh expiration. HttpOnly and SameSite=Lax.",
    "tags": ["auth", "cookies", "security"]
  }'
```

### Querying Memory via Vector Semantic Search
```bash
curl -s "http://127.0.0.1:8787/api/memory/search?q=How%20are%20tokens%20signed%20and%20verified" | jq .
```

### Local-First Execution Protocol
Configure `DISPATCH_LOCAL_FIRST=true` in `.env`. The dispatcher executes tasks on the local `qwen2.5-coder:3b` model first. If and only if the test suite fails or regression breaks occur, it escalates to Claude, slashing external API costs by over 90%.

---

## 🛠️ 7. DevOps & Runtime Playbook

### PM2 Process Supervision
```bash
# Check status of running daemons
pm2 ls

# View real-time output logs
pm2 logs ArunachalaDashboard --lines 40

# Restart specific services with updated environment variables
pm2 restart ArunachalaDashboard DrisyonDashboard ArunachalaTelemetry --update-env

# Persist active configuration across system reboots
pm2 save
```

### Hardware Health & Metal Verification
```bash
# Verify dynamic Apple Silicon host specs detection
curl -s http://127.0.0.1:8787/api/config | jq .host

# Verify Ollama Metal GPU inference
curl -s http://127.0.0.1:11434/api/tags | jq .

# Inspect ReBAC authorization graph
curl -s http://127.0.0.1:8787/api/rebac/inspect | jq .
```

---

## 💡 8. Agency Pro Tips & Core Invariants

1. **Invariant DEC-005: Evidence Over Assertion**  
   Never accept an agent's claim that "all tests pass" without evidence. Every QA pass verdict requires a verified `evidence_refs` payload with actual test runner output (e.g., `ℹ pass 59 ℹ fail 0`). Unverified passes auto-fail.
2. **Invariant DEC-001: Zero Production Credentials**  
   Drisyon produces code bundles and IaC templates. Client CI executes them. The agency repository holds zero production credentials. Staging environments use synthetic data only.
3. **Browser Cache Flushing**  
   If changes to the dashboard UI appear missing after a deployment, press `Cmd + Shift + R` (macOS) or `Ctrl + F5` (Windows) to flush browser-cached CSS and JavaScript.
4. **Unit Economics Guardrail**  
   Ensure at least 85% of all agent reasoning turns run on local `qwen2.5-coder:3b` / `gemma3:4b` to maintain asymmetric profit margins.

---

## 🗺️ 9. Interactive Architecture & Org Diagrams (Archify)

Generated from typed JSON specs pinned to repository source via [`archify.si`](https://archify.si/). Open any `.html` file for interactive search, zoom, dark/light themes, export, and offline direct editing (`Shift+E`).

| Diagram | Interactive HTML | Source Spec |
| :--- | :--- | :--- |
| **System Architecture (HLD)** | [`diagrams/arunachala-hld.html`](diagrams/arunachala-hld.html) | [`arunachala-hld.architecture.json`](diagrams/arunachala-hld.architecture.json) |
| **OpenClaw ↔ ClickUp Wiring** | [`diagrams/openclaw-clickup-wiring.html`](diagrams/openclaw-clickup-wiring.html) | [`openclaw-clickup-wiring.sequence.json`](diagrams/openclaw-clickup-wiring.sequence.json) |
| **Team & Agent Org Chart** | [`diagrams/arunachala-org-chart.html`](diagrams/arunachala-org-chart.html) | [`arunachala-org-chart.tree.json`](diagrams/arunachala-org-chart.tree.json) |
| **Supabase Team Schema (ERD)** | [`diagrams/arunachala-supabase.html`](diagrams/arunachala-supabase.html) | [`arunachala-supabase.erd.json`](diagrams/arunachala-supabase.erd.json) |
| **Approvals & Online Eval Gate** | [`diagrams/approvals-eval-gate.html`](diagrams/approvals-eval-gate.html) | [`approvals-eval-gate.workflow.json`](diagrams/approvals-eval-gate.workflow.json) |

### System Architecture Preview
[![Arunachala High-Level Architecture](diagrams/arunachala-hld.svg)](diagrams/arunachala-hld.html)

### OpenClaw ↔ ClickUp Wiring Preview
[![OpenClaw ClickUp Wiring](diagrams/openclaw-clickup-wiring.svg)](diagrams/openclaw-clickup-wiring.html)

### Team & Agent Org Chart Preview
[![Arunachala Team and Agent Org Chart](diagrams/arunachala-org-chart.svg)](diagrams/arunachala-org-chart.html)

### Supabase Team Schema Preview
[![Arunachala Supabase Schema ERD](diagrams/arunachala-supabase.svg)](diagrams/arunachala-supabase.html)

### Approvals & Online Eval Gate Preview
[![Approvals and Online Eval Gate Workflow](diagrams/approvals-eval-gate.svg)](diagrams/approvals-eval-gate.html)
