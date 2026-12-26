# CLAUDE Legacy Archive (Windows / NSSM / Historical Notes)

Archived from `CLAUDE.md` on 2026-12-26 so active agent context stays focused
on the live macOS Apple Silicon runtime. Keep this file for historical reference
only.

## Legacy Windows / NSSM Setup
- Older Windows installs ran `ArunachalaTelemetry` and `ArunachalaDashboard`
  under NSSM/LocalSystem with `OPERATOR_HOME=C:\Users\<you>` and
  `DISPATCH_BASH_BIN=C:\Program Files\Git\bin\bash.exe`.
- Scheduled task `Arunachala Ollama Watchdog` ran `ollama-watchdog.ps1` every
  5 min against `127.0.0.1:11434/api/tags`.
- `restart-arunachala.ps1` waited 15 s for Cloudflared before killing it.
- Windows `infra/install-teammate.ps1` and `infra/telemetry-daemon.ps1` still
  contain pre-#29 Buzz references.

## Encoding Rules (PowerShell / Windows Compatibility)
- `telemetry.json` and `history.json` must have **no UTF-8 BOM** (`JSON.parse`
  fails on a BOM).
- `.ps1` files must stay **ASCII-only** (Windows PowerShell 5.1 parses BOM-less
  `.ps1` as Windows-1252).

## Historical Incidents & Removals
- **2026-10-20:** Added Cloudflare Access + origin RS256 JWT verification
  (`access-auth.js`) after `server.js` previously ran unauthenticated behind
  the tunnel.
- **2026-11-17 (#29):** Removed Buzz chat integration after an operator key
  leaked into git history; work now arrives through GitHub issues
  (`orchestration/issue-poller.js`).
- **2026-11-18:** Removed old `/canvas/` subpath proxy; replaced on 2026-11-19
  with `CanvasGate` (`canvas-gate.js`) + `canvas-sandbox.js`.
- **2026-11-17:** Historical note had listed `openclaw` as not installed;
  live telemetry on 2026-12-26 shows OpenClaw online on port `18789`.
- **2026-11-23:** Removed unvalidated `/api/agents/repo/preview` and
  `/api/agents/repo/file` endpoints; added `agents-mine.js` ownership checks
  and `teammate-mode.js`.
- **2026-12-26:** Archived 39 untracked root `Dockerfile.*` experiment files
  to `infra/docker/archive-experiments/` and removed an accidental nested HTTPS
  clone (`fuzzy-octo-eureka/`).
