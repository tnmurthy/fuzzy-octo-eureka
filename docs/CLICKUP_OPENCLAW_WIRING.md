# ClickUp ↔ OpenClaw Wiring Contract

Loopback-only integration contract connecting **ClickUp** (10 default lists across `Team Space 90165921929`, `01 Product Engineering`, `01 Nipuna`, `06 Customer Projects`, and `02 Academy Delivery`), **OpenClaw** (`product-scrum` + 10-agent team on `:18789`), and **`ClickUpPoller`** (`/api/dispatch/run`).

Requirements: [`CLICKUP_PRD.md`](CLICKUP_PRD.md) · [`FRD.md`](FRD.md#31b-work-intake--sync-clickup-bridge-arunachaladashboard-8787-only).

## Why loopback HTTP instead of a separate ClickUp MCP server

- `CLICKUP_API_TOKEN` lives in **one** place (`.env` / `SECRETS_ENV_FILE` read by `ArunachalaDashboard :8787` and `ClickUpPoller`).
- Nothing sensitive is duplicated into OpenClaw's secret routes (see [OPENCLAW_WIRING.md](OPENCLAW_WIRING.md)).
- `server.js` scrubs `CLICKUP_*` from dispatched agent environments.
- Every mutation is scoped to the **Team portal only** (`PORTAL === 'team'`, `:8787`) and logged to `logs/task-audit.jsonl`.

## Endpoints (`http://127.0.0.1:8787`)

| Method & Path | Purpose | Notes |
|---|---|---|
| `GET /api/tasks` | Read merged Kanban board (local/Supabase + `cu-<id>` ClickUp cards) | ClickUp run badges attach automatically via `task-links.js` |
| `PATCH /api/tasks/cu-<id>` | Move ClickUp task status (`{ "status": "planning" \| "in_execution" \| "verification" \| "human_review" \| "done" \| "intake" }`) | Updates ClickUp + local cache + audit log |
| `POST /api/tasks` | Create a ClickUp task (`{ "source": "clickup", "clickupListId": "901617573356", "title": "...", "status": "intake", "description": "...", "tags": [] }`) | `clickupListId` must be in `CLICKUP_LIST_IDS` |
| `GET /api/clickup/status` | Cache age, configured lists, task count, sync errors | Never exposes token |
| `POST /api/clickup/sync` | Force immediate sync of tasks, subtasks, priorities, and due dates into `logs/clickup-tasks.json` | Returns `{ ok, syncedAt, lists, count, errors }` |
| `POST /api/clickup/docs/sync` | Ingest ClickUp Docs v3 pages into `drisyon-memory.json` | Idempotent via `metadata.sourceRef = "clickup-doc:<docId>"` |
| `GET /api/clickup/tasks/cu-<id>` | Fetch full task description, metadata, and last 20 comments | Comment fetch failure degrades cleanly to `[]` |
| `POST /api/clickup/tasks/cu-<id>/comment` | Post comment `{ "text": "..." }` (1–4000 chars) | Audit-logged |
| `POST /api/clickup/tasks/cu-<id>/tag` | Add/remove workflow tag `{ "tag": "...", "action": "add" \| "remove" }` | Allowlist only (updates local cache + audit log) |

### Allowed workflow tags on `/tag`

- Static: `agent:ready`, `agent:hermes`, `agent:claude`, `agent:codex`, `agent:auto`, `agent:noop`, `agent:confirmed`, `agent:needs-confirm`
- Persona: `specialist:<slug>`
- Disallowed (rejected with `400`): `agent:running` (owned exclusively by `ClickUpPoller`) and any arbitrary tags.

## Division of labor

| Layer | Role | Calls used |
|---|---|---|
| **OpenClaw `product-scrum`** | 3h review across `cu-*` cards; Telegram approval gate (`approve all \| approve 1,3 \| skip 2`) | `GET /api/tasks`, `PATCH /api/tasks/cu-<id>`, `POST /api/clickup/tasks/cu-<id>/tag` |
| **OpenClaw non-code agents** (`product-manager`, `qa`, `research`, `release-notes`) | Specs, checklists, research summaries, changelogs | `GET /api/clickup/tasks/cu-<id>`, `POST /api/clickup/tasks/cu-<id>/comment` |
| **`ClickUpPoller` + `/api/dispatch/run`** (`hermes` / `claude` / `codex` / `noop`) | Isolated git worktree execution (`clickup/<id>`), eval gate, PR review handoff | Triggered by tag `agent:ready` (creator must match `CLICKUP_AUTHORS` or token owner) |

## Checklist for `~/.openclaw/workspaces/product-scrum/kanban-scrum.mjs`

1. Allow `cu-[a-zA-Z0-9]+` card IDs (do not filter cards to UUID-only or `TASK-*`-only).
2. Read full task context via `GET /api/clickup/tasks/cu-<id>` before assigning specs/reviews.
3. Only call `PATCH /api/tasks/cu-<id>`, `POST .../comment`, or `POST .../tag` **after explicit Telegram approval**.

## Activation & `agent:noop` smoke test

```bash
# 1. Reload dashboard and start ClickUpPoller
npm run reload
pm2 start ecosystem.config.js --only ClickUpPoller && pm2 save

# 2. Verify cache & status
curl -s http://127.0.0.1:8787/api/clickup/status | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d)"

# 3. Smoke-test full task read (replace <id> with a real cu-... id from /api/tasks)
curl -s http://127.0.0.1:8787/api/clickup/tasks/cu-<id>

# 4. Sync ClickUp Docs v3 into drisyon-memory.json
curl -s -X POST http://127.0.0.1:8787/api/clickup/docs/sync

# 5. Safe dispatch dry-run (no edits, no tokens spent):
#    Tag a test ClickUp task with both `agent:noop` and `agent:ready`
#    (or POST /api/clickup/tasks/cu-<id>/tag). Watch ClickUpPoller claim it,
#    run noop, comment the run ID, and move it to `in review`.
```

For `Ghar3D Studio`, set `CLICKUP_REPO_MAP=1301230000002597=cautious-ghar` in `.env` and restart `ClickUpPoller --update-env`.
