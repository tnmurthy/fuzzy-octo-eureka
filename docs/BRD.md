# Arunachala Operations Center (`fuzzy-octo-eureka`) — Business Requirements Document (BRD)

- **Project:** `fuzzy-octo-eureka` (Arunachala Operations Center)
- **Status:** Baseline Platform BRD (Wave 1 · ClickUp `cu-14zervz4u3c`)
- **Date:** 2026-12-27
- **Companion docs:** [`PRD.md`](PRD.md) · [`FRD.md`](FRD.md) · [`HLD.md`](HLD.md) · [`CLICKUP_PRD.md`](CLICKUP_PRD.md) · [`CLICKUP_OPENCLAW_WIRING.md`](CLICKUP_OPENCLAW_WIRING.md) · [`WIKI.md`](WIKI.md)

---

## 1. Executive Summary & Business Problem

Operating a multi-project AI workforce across local models, frontier coding CLIs, GitHub repositories, ClickUp boards, and OpenClaw agents requires strict control over **execution safety**, **model cost**, **tenant isolation**, and **auditability**. Without a unified control plane, teams risk runaway API spend, leaked secrets, unreviewed host changes, and fragmented task status across tools.

**Arunachala Operations Center** provides a self-hosted, PM2-supervised control plane on macOS Apple Silicon (`M5 Max`, `18` cores, `36 GB` RAM) that routes high-volume tasks to local Ollama inference first, escalates to frontier agents only within hard caps, and unifies monitoring, memory, approvals, and external trackers behind Cloudflare Access.

## 2. Business Goals & Outcomes

| Goal | Mechanism / Measure |
|---|---|
| Local-first unit economics | Route routine chat, triage, embeddings, and default `IssuePoller`/`ClickUpPoller` runs to local Ollama (`hermes`, `gemma4:12b`, `gemma3:4b`, `nomic-embed-text`) |
| Bounded paid spend | Hard daily paid-run cap (`DISPATCH_DAILY_PAID_RUNS`, default `20`), per-run `budget-guard.js`, unified `trace_id` cost/score tracking (`GET /api/costs`) |
| Safe autonomous delivery | Isolated git worktrees, `secret-scan.js` before push, online `eval-gate.js` (`POLLER_MIN_EVAL_SCORE`), `teammate-mode.js`, and human approval gates |
| Unified operational visibility | One dashboard surface (`/agents`, `/agents/ops`, `/wiki`, `/spec`, `/context`, `/costing`, `/invoicing`, `/evals`) synced with GitHub, ClickUp (10 lists), and optional Supabase |
| Strict portal/tenant isolation | Separate Team (`:8787`) and Drisyon (`:8788`) portals; fail-closed Cloudflare Access RS256 JWT; `STRICT_TENANT_ISOLATION` defaults `true`; ClickUp scoped strictly to `:8787` |

## 3. Stakeholders & Decision Rights

| Stakeholder | Portal / Channel | Authority |
|---|---|---|
| **Platform Owner / Admin** (`ADMIN_USERS`) | Localhost or CF Access email | Manage `DISPATCH_DAILY_PAID_RUNS`, `teammate-mode.js`, repos, approvals, and final PR/Sovereign reviews |
| **Teammates** | `team.mytestbed.tech` (`:8787`) | Submit requests under enforced teammate mode (`sandbox` / `readonly`), review shared context/tasks within permissions |
| **Drisyon Portal Users** | `drisyon.mytestbed.tech` (`:8788`) | Tenant-isolated workspace (`STRICT_TENANT_ISOLATION=true`); no access to Team-only ClickUp routes |
| **OpenClaw `product-scrum` & Team** | Loopback `:18789` → `:8787` | 3 h Kanban triage (Telegram approval gate), non-code specs/checklists/comments via loopback routes |
| **Autonomous Agents** (`hermes`, `claude`, `codex`, `noop`) | Isolated worktrees | Execute scoped tasks; cannot push directly or inherit bot/ClickUp credentials |

## 4. Scope & Non-Goals

- **In scope:** Dual PM2-supervised dashboards, `IssuePoller` (GitHub), `ClickUpPoller` (10 lists + Docs v3), `NightlyEval`, `CanvasGate` (protecting OpenHands `:3000`), `ArunachalaTelemetry`, `CloudflareTunnel`, 4-tier local memory (`drisyon-memory.json`) + optional Supabase sync, LangChain/LangGraph feature-flagged orchestration, and 268 pinned specialist personas.
- **Out of scope:** Public SaaS hosting for external organizations; copying `service_role` Supabase keys to workstations; exposing OpenHands (`:3000`) or OpenClaw (`:18789`) publicly without Access JWT auth; unauthenticated inbound webhooks.

## 5. Cross-Project Role (Wave 1 Foundation)

This repository acts as the **operational platform layer** consuming the collaboration vocabulary/lifecycle from `ai-collaboration` and supervising downstream execution/tracking across `c2c`, `bov`, and ClickUp (`Team Space` + `Drisyon_BOV`).
