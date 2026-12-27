# ClickUp Integration — BRD & PRD

> **Note:** This repository did not previously have standalone BRD or PRD files (requirements lived in [`FRD.md`](FRD.md) and [`HLD.md`](HLD.md)). This document captures the **Business Requirements (BRD)** and **Product Requirements (PRD)** for the ClickUp ↔ ArunachalaDashboard ↔ OpenClaw integration.

- **Status:** Shipped (Phase 1 & 2) · As of 2026-12-27
- **Related docs:** [`FRD.md`](FRD.md) · [`HLD.md`](HLD.md) · [`CLICKUP_OPENCLAW_WIRING.md`](CLICKUP_OPENCLAW_WIRING.md)

---

## Part A — Business Requirements (BRD)

### 1. Business problem & objective
Engineering, Academy Delivery, Nipuna FinTech, and Customer Projects are tracked in ClickUp (`Drisyon_BOV` workspace), while autonomous coding execution, eval gating, and OpenClaw Scrum reviews run inside `ArunachalaDashboard (:8787)`. Without synchronization, teams copy task details manually, lose priority/deadline context, and cannot route approved work directly to local or frontier agents with auditability.

### 2. Business goals & KPIs
| Goal | Metric / Target |
|---|---|
| Single source of truth for active delivery | 100% of configured ClickUp lists synced to `/api/tasks` within 60 s |
| Faster safe handoff from planning to execution | ClickUp `agent:ready` tasks claimed automatically without manual CLI dispatch |
| Lower frontier token spend | Default dispatched runs use free local `hermes`; paid agents require explicit tags & daily cap |
| Stronger agent context | Active ClickUp Docs ingested into `drisyon-memory.json` without duplicates |
| Zero credential sprawl | `CLICKUP_API_TOKEN` stays in one host process; never exposed to OpenClaw or agent runs |

### 3. Stakeholders & decision rights
- **Workspace Owner / Operator** — approves task moves, agent dispatches (`agent:ready` + `CLICKUP_AUTHORS`), and Telegram Scrum proposals.
- **OpenClaw Scrum Master (`product-scrum`)** — reviews merged Kanban every 3 h (09:00–21:00 IST); proposes moves, comments, and `agent:ready` promotions (Telegram approval-gated).
- **OpenClaw Non-Code Agents** (`product-manager`, `qa`, `research`, `release-notes`) — draft specs, QA checklists, research summaries, and release notes as ClickUp comments.
- **Coding Agents** (`hermes`, `claude`, `codex`, `noop`) — execute code tasks in isolated git worktrees on `clickup/<id>` branches.

### 4. Scope
- **In scope (Team portal `:8787` only):**
  - 10 active ClickUp lists in workspace **Ramana (`90161410386`)**:
    - `Team Space` (`90165921929`): `Post-Incorporation Setup` (`901612712071`), `Company Name Registration` (`901612712072`), `Get Started with ClickUp` (`901612712075`)
    - `Drisyon_BOV` / `01 Product Engineering`: `Engineering Projects` (`901617573356`), `Ghar3D Studio (cautious-ghar)` (`1301230000002597`)
    - `Drisyon_BOV` / `01 Nipuna`: `AI Agents in FinTech` (`901617630463`)
    - `Drisyon_BOV` / `06 Customer Projects`: `BBAT - Indian Railways Kiosk & Portal` (`901617658283`)
    - `Drisyon_BOV` / `02 Academy Delivery`: `Curriculum Tracks` (`901617573370`), `Cohorts` (`901617573380`), `Cyber Cohort 01 – GTM (Nov 2026)` (`1301230000004575`)
  - Two-way status sync across the 6-stage Kanban pipeline (`intake`, `planning`, `in_execution`, `verification`, `human_review`, `done`).
  - Sync of **priorities**, **due dates**, and **subtasks** (with parent references and priority/due-date sorting).
  - Tag-driven dispatch queue (`agent:ready`) with author allowlist, optional LangGraph triage, eval gate, and ClickUp comment/status writeback.
  - Loopback bridge routes (`GET /api/clickup/tasks/cu-<id>`, `POST .../comment`, `POST .../tag`, `POST /api/clickup/docs/sync`).
  - ClickUp Docs v3 ingestion into `drisyon-memory.json` with idempotent deduplication.
- **Out of scope / Non-goals:**
  - Public unauthenticated ClickUp webhook endpoints (blocked by Cloudflare Access fail-closed policy).
  - Copying `CLICKUP_API_TOKEN` into OpenClaw secret routes or agent worktrees.
  - Exposing ClickUp tasks on `DrisyonDashboard (:8788)` (isolated to HTTP 404).
  - Syncing `cancelled` tasks onto the active Kanban board.

---

## Part B — Product Requirements (PRD)

### 5. User stories
1. **As an operator**, I see active ClickUp tasks, subtasks, priorities, and due dates on `/api/tasks` alongside Supabase/`TASKS.md` cards, sorted by urgency and deadline.
2. **As an operator**, dragging or patching a `cu-<id>` card updates its real status in ClickUp and logs the transition in `logs/task-audit.jsonl`.
3. **As an operator**, adding `agent:ready` (plus optional `agent:<name>` / `specialist:<slug>`) to a ClickUp task I authored triggers an isolated run and reports run ID, eval score, and summary back to ClickUp.
4. **As OpenClaw `product-scrum` / non-code agents**, I can fetch full task descriptions + recent comments, post structured findings, and add/remove allowlisted workflow tags via loopback `127.0.0.1:8787` after Telegram approval.
5. **As an AI agent**, I can retrieve ClickUp Docs (SOPs, notes, runbooks) through `drisyon-memory.json` search without duplicate entries after repeated syncs.

### 6. Security & trust requirements
- Portal isolation: `PORTAL === 'team'` only (`:8788` returns `404`).
- Env scrubbing: `CLICKUP_*` deleted from `dispatchEnv` in `server.js` before spawning any agent run.
- Tag allowlist: `POST /api/clickup/tasks/cu-<id>/tag` rejects `agent:running` and arbitrary tags (`400`).
- Author gating: `ClickUpPoller` fails closed if `CLICKUP_AUTHORS` and token owner are unknown.
- Token hygiene: HTTP errors never include the token value.

### 7. Risks & mitigations
| Risk | Mitigation |
|---|---|
| Duplicate memory entries on Doc sync | Deterministic `metadata.sourceRef = "clickup-doc:<docId>"`; unchanged skipped, changed updated in place |
| Unintended spend from ClickUp tags | Author allowlist, default local `hermes`, `DISPATCH_DAILY_PAID_RUNS`, eval gate, and `agent:noop` dry-run |
| Single ClickUp list outage breaking sync | Per-list try/catch; healthy lists still persist atomically to `logs/clickup-tasks.json` |
| Kanban ID collisions across stores | `cu-<clickupId>` prefix separates ClickUp cards from Supabase UUIDs and `TASK-*` IDs |

### 8. Acceptance criteria
- `GET /api/clickup/status` reports `enabled: true`, 10 configured lists, and `errors: []`.
- `GET /api/tasks` merges `cu-*` cards including `priority`, `dueDate`, and `parentId`/`isSubtask` when present.
- `POST /api/clickup/docs/sync` ingests non-empty ClickUp Docs v3 pages and reports `unchanged` on an immediate second run.
- `GET /api/clickup/tasks/cu-<id>`, `POST .../comment`, and `POST .../tag` enforce validation, allowlists, audit logging, and Team-portal scoping.
- `GET http://127.0.0.1:8788/api/clickup/status` returns `404`.
