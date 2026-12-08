# OpenClaw → Team / Drisyon wiring

Wiring the OpenClaw gateway (a second, local personal-AI runtime) into the same
picture as the Hermes agent and the two public portals.

## What OpenClaw is here

- `openclaw` `v2026.11.4`, a **personal AI gateway**: 118 agents, 13 sessions,
  default agent `main`, auth token present, **loopback-only**
  `ws://127.0.0.1:18789` (HTTP control UI on the same port; `/health`, `/rpc`).
- Tailscale exposure: **off**. Telemetry: off. Memory: enabled.
- Health flags (not blockers for wiring): update to `2026.11.11` stalled (still
  serving `2026.11.4`); 28 degraded secret routes; pending startup migrations.

## Why phased

"Wiring OpenClaw with the portals" has three very different shapes with
different blast radius. Phase A is safe and reversible; Phase C exposes a
**personal AI gateway to the internet** and is gated on an explicit decision.

## Phase A — Local status bridge + dashboard tile (SAFE, in progress)

- `orchestration/openclaw-bridge.js` — read-only local bridge. Probes
  `:18789/health` and runs `openclaw status --json`, normalizes to a compact
  tile shape. **Never emits credential values or secret routes** (only counts).
  - `node orchestration/openclaw-bridge.js` → normalized status JSON
  - `node orchestration/openclaw-bridge.js --health` → liveness only
  - Tests: `evals/openclaw-bridge.test.js` (`node --test evals/openclaw-bridge.test.js`).
- **Next (production path, scope with tests before merge):** add an "OpenClaw"
  tile to `server.js` that calls the bridge locally. The fetch is loopback-only,
  so no new public surface is added — the portals already expose the dashboard,
  not the gateway.

## Phase B — Cross-agent bridge (LOCAL)

OpenClaw ships `a2a`, `mcp-relay`, `mcp-events`, `agentsapi` extensions. Bridge
OpenClaw to Hermes as a peer locally (e.g. expose OpenClaw agents over MCP / A2A
on loopback so the Hermes dispatch can fan work out to them, and vice-versa).
No public exposure. Direction + protocol to be chosen with the user.

## Phase C — Public exposure (RISKY — needs explicit approval)

Add `openclaw.mytestbed.tech` → `:18789` to the shared Cloudflare Tunnel
(`~/.cloudflared/config.yml`, ingress, pm2 `CloudflareTunnel`).

**Do NOT do this without:**
- an explicit user decision to expose the gateway publicly, and
- authentication on the route. `team.mytestbed.tech` is behind Cloudflare Access
  SSO; a new `openclaw.mytestbed.tech` route would need the same (or stricter)
  auth, otherwise a personal AI gateway with 118 agents + secrets is internet
  reachable with no barrier. The gateway's own auth token is a second factor but
  not a substitute for CF Access.
- Keep `bind: 127.0.0.1` on the gateway; only the tunnel's ingress reaches it.

## Security notes

- The bridge (`orchestration/openclaw-bridge.js`) is read-only and never surfaces
  credential/secret values — only counts and safe metadata.
- OpenClaw holds degraded secret routes for its agents; never proxy or log those.
- Prefer loopback + CF Access SSO over any direct public bind.
