# Online Eval Gate — Scoring Live Runs (Harness Fix #1)

> Priority 1 of the 4 harness gaps flagged in `wiki.html #sec-harness` / `docs/WIKI.md §2b3`.
> Status: Phase A–C IMPLEMENTED (`orchestration/eval-gate.js`, `approvals.js`, `issue-poller.js`, `claude-usage.mjs`, `hermes-usage.mjs`, `team-store/costs.js`).

## 1. Why

The video's component 6 is **Evaluation & Feedback Loops**: "Test the agent against
golden tasks with hidden test suites and use external evidence." We already have the
machinery — `evals/eval-runner.js` runs golden tasks **through the real dispatch
script** (worktree, rules, sandbox, ledger), grades with hidden tests, and publishes a
leaderboard at `/api/eval/leaderboard`. The gap: that eval path is a **separate
invocation**. A *production* run on the dashboard or CLI is only checked for "did the
process exit 0 / did its own tests pass," not for an **independent quality score**.

So a run can look green while regressing quality. This doc scopes closing that gap.

## 2. Current state (verified this branch)

- `evals/eval-runner.js` — fixture repo → `agent-dispatch.sh <agent> <repo> <branch>
  <prompt> <runId>` → copy grader over the worktree → run `task.testCommand` → read
  turns/cost/duration → score via `eval-harness.js` → append to the ledger.
- `evals/golden/` — 12 golden tasks (async-cache-race, off-by-one-pagination,
  path-traversal-guard, sqlite-wal-concurrency, …).
- `evals/retrieval/retrieval-eval.js` — BM25 + hybrid retrieval eval (#68).
- `evals/injection/` — prompt-injection eval (pairs with the #2581340 fix).
- `trajectory-eval.js` — `evaluateTrajectory()` scores a run's step-by-step behaviour.
- Read-back: `/api/eval/leaderboard` (per agent, per task).

## 3. Goal

Turn the offline eval suite into a **gate** that runs (optionally, by default for
higher-risk tiers) on real dispatches, producing a per-run quality score that the
dashboard shows alongside exit status and that can block a PR merge.

## 4. Design (phased, smallest-viable first)

### Phase A — Shadow scoring (no gating, zero regression risk)
1. After a production run's END is written to `runs.jsonl`, a lightweight job selects the
   run's task and, if a matching `evals/golden/<id>` exists, runs the **grader only**
   (not the whole fixture) against the produced diff/worktree.
2. Score → `runs.jsonl` as a `eval_score` field + a new `*.<portal>.json` summary.
3. Surface `eval_score` on the Agent Runs row + `run-steps.js` timeline, next to exit code.
   Nothing blocks yet.

### Phase B — Tier-aware gating
- `review`-level tasks (low risk): shadow score only.
- `edit`-level tasks: score must clear a threshold (default e.g. 0.8) to auto-open a PR;
  below threshold → route to `approval-mcp.js` human review (reuse existing approvals).
- Reuse `claude-limit.js`-style gating so a failing score never spends paid tokens.

### Phase C — Unified trace (pairs with gap #8)
- One `trace_id` across `dispatch → run → eval → PR`, written to the same ledger the
  telemetry daemon already ingests, so the Costs page can show *score per $*.

## 5. Risks / guardrails
- **Never block the build blind.** Phase A is observational; gating (B) is opt-in per
  portal via a flag, with a clear "gate disabled" fallback so a flaky grader can't stall
  every run.
- **Cost.** Graders run the same sandbox; cap concurrent graders and reuse the daily
  paid-runs cap so eval runs don't blow the budget.
- **Flaky grades.** A single grader run is noisy; require N-of-M agreement before
  blocking a merge (mirror the golden-task retry discipline).
- **Isolation.** Graders run in the run's worktree only; the grader is copied in *after*
  the agent finishes (already true in eval-runner) so the agent can't see hidden tests.

## 6. Definition of done
- [x] Phase A live in `agent-dispatch.sh` (`orchestration/eval-gate.js`); `eval_score`, `trajectory_ok`, `gate_verdict`, and `trajectory_flags` recorded to `runs.jsonl` and surfaced on `/agents/ops`.
- [x] Phase B tier-aware gating (`gateDecision`) + `approvals.js` review-card routing (`POLLER_EVAL_GATE_MODE=approval|flag|block`, read-only/review tiers shadow-only).
- [x] Phase C unified `trace_id` across `runs.jsonl`, `.eval.json`, `claude-usage.mjs`, `hermes-usage.mjs`, and `efficiencyByTrace()` in `/api/costs`.
- [x] Golden-task grader regression gate step wired in `.github/workflows/ci.yml` (deterministic fixture-fail / solution-pass validation; live model runs remain in `NightlyEval`).

## 7. Open questions
- Score threshold per task class (coding vs docs vs security).
- Who owns grader authoring for new tasks (Doc Scribe? QA Lead?).
- Does a failing gate block merge or only flag? (Decision: flag first, block second.)
