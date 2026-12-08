'use strict';

// orchestration/openclaw-bin.js
//
// Resolve the absolute path to the `openclaw` CLI so the status poller does NOT
// depend on the process's PATH. A service / pm2 / NSSM daemon inherits a PATH
// that omits the user's npm or nvm global bin dir, so a bare 'openclaw'
// silently fails there and the poller never produces a cache. We probe the
// common global-bin locations (newest nvm first), and fall back to PATH
// resolution when nothing is found, so machines that already have openclaw on
// PATH keep working.
//
// Pure + injectable: env / home / platform / isFile / readDir are deps so the
// tests are hermetic; the defaults read the real environment so server.js can
// call resolveOpenclawBin() with no arguments.

const fs = require('fs');
const os = require('os');
const path = require('path');

function resolveOpenclawBin(opts = {}) {
  const env = opts.env || process.env;
  const home = opts.home || env.OPERATOR_HOME || os.homedir();
  const platform = opts.platform || process.platform;
  const isFile =
    opts.isFile ||
    ((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch (_) {
        return false;
      }
    });
  const readDir =
    opts.readDir ||
    ((p) => {
      try {
        return fs.readdirSync(p);
      } catch (_) {
        return [];
      }
    });

  // 1. Explicit escape hatch wins (machine-specific override). No existence
  //    check: an operator who set OPENCLAW_BIN means it.
  if (env.OPENCLAW_BIN && env.OPENCLAW_BIN.trim()) return env.OPENCLAW_BIN.trim();

  // 2. Windows: the npm global bin under the user profile (LocalSystem's $HOME
  //    is the system profile, so USERPROFILE must be addressed explicitly).
  if (platform === 'win32') {
    const u = env.USERPROFILE || home;
    const cmd = path.join(u, 'AppData', 'Roaming', 'npm', 'openclaw.cmd');
    if (isFile(cmd)) return cmd;
    return 'openclaw';
  }

  // 3. Non-Windows: probe the common global-bin locations, newest nvm version
  //    first, then the usual fixed dirs.
  const candidates = [];
  const nvmRoot = path.join(home, '.nvm', 'versions', 'node');
  for (const v of readDir(nvmRoot)
    .filter((d) => d.startsWith('v'))
    .sort()
    .reverse()) {
    candidates.push(path.join(nvmRoot, v, 'bin', 'openclaw'));
  }
  candidates.push(
    path.join(home, '.local', 'bin', 'openclaw'),
    '/opt/homebrew/bin/openclaw',
    '/usr/local/bin/openclaw',
  );
  for (const c of candidates) {
    if (isFile(c)) return c;
  }

  // 4. Nothing on disk: fall back to PATH resolution (keeps working on machines
  //    where openclaw IS on PATH).
  return 'openclaw';
}

module.exports = { resolveOpenclawBin };
