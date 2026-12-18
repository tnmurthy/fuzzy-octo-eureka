// node --test orchestration/agent-dispatch.test.js
// Drives agent-dispatch.sh's `auto` mode end to end against a throwaway git
// repo, with stub hermes and claude scripts standing in for the real CLIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

// Every run here takes the local-model lock: keep it away from the real one.
process.env.LOCAL_MODEL_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-lock-')) + '/local-model.lock';

const BASH = process.env.DISPATCH_BASH_BIN || (process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash');
const SCRIPT = path.join(__dirname, 'agent-dispatch.sh');
const posix = (p) => p.replace(/\\/g, '/');

// Stands in for \`hermes chat -q <prompt> --oneshot --format stream-json --in <wt>\`.
const HERMES_STUB = `#!/usr/bin/env bash
wt=""; while [ $# -gt 0 ]; do [ "$1" = --in ] && { wt="$2"; shift; }; shift; done
case "$STUB_LOCAL" in
  fix)  echo local > "$wt/fixed"; git -C "$wt" add -A; git -C "$wt" -c user.email=t@t -c user.name=t commit -qm local ;;
  junk) echo junk > "$wt/junk.txt" ;;
  fail) exit 3 ;;
esac
`;
const CLAUDE_STUB = `#!/usr/bin/env bash
[ -n "$CLAUDE_ARGS" ] && printf '%s\\n' "$@" > "$CLAUDE_ARGS"
echo claude > fixed; git add -A; git -c user.email=t@t -c user.name=t commit -qm claude
touch "$CLAUDE_MARK"
echo '{"type":"system","subtype":"init","model":"claude-sonnet-test"}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"fixed","new_string":"SECRET-CONTENT"}}]}}'
echo '{"type":"result","subtype":"success","result":"done","is_error":false,"total_cost_usd":0.05,"duration_ms":1000,"num_turns":2,"usage":{"input_tokens":10,"cache_creation_input_tokens":100,"cache_read_input_tokens":0,"output_tokens":20},"modelUsage":{"claude-sonnet-test":{}}}'
`;

function setup({ withTests }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  if (withTests) fs.writeFileSync(path.join(repo, '.arunachala-test'), 'test -f fixed\n');
  git('add', '-A');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'hermes-stub'), HERMES_STUB, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude'), CLAUDE_STUB, { mode: 0o755 });
  const prompt = path.join(dir, 'prompt.txt');
  fs.writeFileSync(prompt, 'make the tests pass');
  return { dir, repo, bin, prompt, runs: path.join(dir, 'runs') };
}

function dispatch(t, stubLocal) {
  const mark = path.join(t.dir, 'claude-ran');
  const ledger = path.join(t.dir, 'ai-calls.jsonl');
  const res = spawnSync(BASH, [posix(SCRIPT), 'auto', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${t.bin}${path.delimiter}${process.env.PATH}`,
      AGENT_RUNS_DIR: posix(t.runs),
      HERMES_BIN: posix(path.join(t.bin, 'hermes-stub')),
      AGENT_HERMES_SANDBOX: 'off', // the sandbox has its own tests below
      STUB_LOCAL: stubLocal,
      CLAUDE_MARK: posix(mark),
      AI_CALLS_FILE: posix(ledger),
    },
  });
  const lines = fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const worktree = path.join(t.dir, 'repo--task-x');
  const calls = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { res, end: lines.at(-1), claudeRan: fs.existsSync(mark), worktree, calls, log: fs.readFileSync(path.join(t.runs, 'run-1.log'), 'utf8') };
}

test('auto: local fix passes the tests - claude never runs', () => {
  const r = dispatch(setup({ withTests: true }), 'fix');
  assert.equal(r.res.status, 0, r.log);
  assert.equal(r.end.status, 'done');
  assert.equal(r.end.escalated, false);
  assert.equal(r.claudeRan, false);
  assert.equal(r.calls.length, 0, 'no paid call when local passes');
  assert.equal(fs.readFileSync(path.join(r.worktree, 'fixed'), 'utf8').trim(), 'local');
});

test('auto: local attempt fails the tests - reset, then claude', () => {
  const r = dispatch(setup({ withTests: true }), 'junk');
  assert.equal(r.res.status, 0, r.log);
  assert.equal(r.end.escalated, true);
  assert.equal(r.claudeRan, true);
  assert.equal(fs.existsSync(path.join(r.worktree, 'junk.txt')), false, 'local attempt was not thrown away');
  assert.match(r.log, /tests failed .* escalating to claude/);
  // the paid run is in the ledger with its real cost; the log stays readable
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].provider, 'anthropic');
  assert.equal(r.calls[0].cost_usd, 0.05);
  assert.equal(r.calls[0].input_tokens, 110);
  assert.equal(r.calls[0].run_id, 'run-1');
  assert.match(r.log, /^done$/m);
  // claude's steps stream into the log as they happen, inputs summarised
  assert.match(r.log, /== claude started \(model claude-sonnet-test\)/);
  assert.match(r.log, /🔧 Edit fixed/);
  assert.match(r.log, /== claude finished: success · 2 turns · \$0\.0500/);
  assert.ok(!r.log.includes('SECRET-CONTENT'), 'a tool input body leaked into the log');
});

test('claude: the run exits with claude\'s code, not the log formatter\'s', () => {
  const t = setup({ withTests: false });
  fs.writeFileSync(path.join(t.bin, 'claude'), '#!/usr/bin/env bash\necho \'{"type":"result","subtype":"error_max_turns","is_error":true}\'\nexit 7\n', { mode: 0o755 });
  const r = dispatch(t, 'fix');
  assert.equal(r.res.status, 7, r.log);
  assert.equal(r.end.status, 'failed');
  assert.equal(r.end.exit_code, 7);
});

test('auto: local agent errors - claude takes over', () => {
  const r = dispatch(setup({ withTests: true }), 'fail');
  assert.equal(r.end.escalated, true);
  assert.equal(r.claudeRan, true);
  assert.match(r.log, /failed \(exit 3\) - escalating/);
});

test('auto: no tests in the repo - straight to claude, local never tried', () => {
  const r = dispatch(setup({ withTests: false }), 'fix');
  assert.equal(r.end.escalated, true);
  assert.equal(r.claudeRan, true);
  assert.equal(fs.readFileSync(path.join(r.worktree, 'fixed'), 'utf8').trim(), 'claude');
  assert.match(r.log, /no tests to check/);
});

test('the run log records the task title and specialist, not the appended guidance', () => {
  const t = setup({ withTests: false });
  fs.writeFileSync(t.prompt, 'Short task\n---\nSpecialist role: work this task as Code Reviewer\nlots of guidance');
  const res = spawnSync(BASH, [posix(SCRIPT), 'noop', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: { ...process.env, AGENT_RUNS_DIR: posix(t.runs), AGENT_TASK_TITLE: 'Short task', AGENT_SPECIALIST: 'engineering-code-reviewer' },
  });
  assert.equal(res.status, 0, res.stderr);
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal(start.task, 'Short task');
  assert.equal(start.specialist, 'engineering-code-reviewer');
});

test('the run log records who asked and on which portal', () => {
  const t = setup({ withTests: false });
  const res = spawnSync(BASH, [posix(SCRIPT), 'noop', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: { ...process.env, AGENT_RUNS_DIR: posix(t.runs), AGENT_BY: 'asha@example.com', AGENT_PORTAL: 'drisyon' },
  });
  assert.equal(res.status, 0, res.stderr);
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal(start.by, 'asha@example.com');
  assert.equal(start.portal, 'drisyon');
});

test('without a specialist the run log has no specialist field', () => {
  const t = setup({ withTests: false });
  const env = { ...process.env, AGENT_RUNS_DIR: posix(t.runs) };
  delete env.AGENT_SPECIALIST;
  delete env.AGENT_TASK_TITLE;
  const res = spawnSync(BASH, [posix(SCRIPT), 'noop', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], { encoding: 'utf8', env });
  assert.equal(res.status, 0, res.stderr);
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal('specialist' in start, false);
  assert.equal(start.task, 'make the tests pass');
});

test('the run log records issueRepo, issueNumber and taskId', () => {
  const t = setup({ withTests: false });
  const res = spawnSync(BASH, [posix(SCRIPT), 'noop', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: { ...process.env, AGENT_RUNS_DIR: posix(t.runs), AGENT_ISSUE_REPO: 'tnmurthy/fuzzy-octo-eureka', AGENT_ISSUE_NUMBER: '70', AGENT_TASK_ID: 'task-123' },
  });
  assert.equal(res.status, 0, res.stderr);
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal(start.issueRepo, 'tnmurthy/fuzzy-octo-eureka');
  assert.equal(start.issueNumber, 70);
  assert.equal(start.taskId, 'task-123');
});

test('without issueRepo/issueNumber/taskId the run log has none of those fields', () => {
  const t = setup({ withTests: false });
  const env = { ...process.env, AGENT_RUNS_DIR: posix(t.runs) };
  delete env.AGENT_ISSUE_REPO;
  delete env.AGENT_ISSUE_NUMBER;
  delete env.AGENT_TASK_ID;
  const res = spawnSync(BASH, [posix(SCRIPT), 'noop', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], { encoding: 'utf8', env });
  assert.equal(res.status, 0, res.stderr);
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal('issueRepo' in start, false);
  assert.equal('issueNumber' in start, false);
  assert.equal('taskId' in start, false);
});

test('a follow-up resumes the earlier claude session and records its parent run', () => {
  const t = setup({ withTests: false });
  const argsFile = path.join(t.dir, 'claude-args');
  const res = spawnSync(BASH, [posix(SCRIPT), 'claude', posix(t.repo), 'task/x', posix(t.prompt), 'run-2'], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${t.bin}${path.delimiter}${process.env.PATH}`, AGENT_RUNS_DIR: posix(t.runs),
      CLAUDE_ARGS: posix(argsFile), CLAUDE_MARK: posix(path.join(t.dir, 'm')), AI_CALLS_FILE: posix(path.join(t.dir, 'ai.jsonl')),
      AGENT_RESUME_SESSION: '0f4c2a1e-8b7d-4c3a-9e2f-1a2b3c4d5e6f', AGENT_PARENT_RUN: 'run-1',
    },
  });
  assert.equal(res.status, 0, res.stderr);
  const args = fs.readFileSync(argsFile, 'utf8').split('\n');
  const i = args.indexOf('--resume');
  assert.ok(i > 0, 'claude got --resume');
  assert.equal(args[i + 1], '0f4c2a1e-8b7d-4c3a-9e2f-1a2b3c4d5e6f');
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal(start.parent, 'run-1');
});

test('a malformed session id is never passed to claude', () => {
  const t = setup({ withTests: false });
  const argsFile = path.join(t.dir, 'claude-args');
  const res = spawnSync(BASH, [posix(SCRIPT), 'claude', posix(t.repo), 'task/x', posix(t.prompt), 'run-3'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${t.bin}${path.delimiter}${process.env.PATH}`, AGENT_RUNS_DIR: posix(t.runs), CLAUDE_ARGS: posix(argsFile),
      CLAUDE_MARK: posix(path.join(t.dir, 'm')), AI_CALLS_FILE: posix(path.join(t.dir, 'ai.jsonl')), AGENT_RESUME_SESSION: 'x; rm -rf /' },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.readFileSync(argsFile, 'utf8').includes('--resume'), false);
});

// --- approval levels and cards (approval-levels.js, approval-mcp.js) ---------

function runClaude(t, extraEnv, runId = 'run-a') {
  const argsFile = path.join(t.dir, `claude-args-${runId}`);
  const res = spawnSync(BASH, [posix(SCRIPT), 'claude', posix(t.repo), `task/${runId}`, posix(t.prompt), runId], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${t.bin}${path.delimiter}${process.env.PATH}`, AGENT_RUNS_DIR: posix(t.runs),
      CLAUDE_ARGS: posix(argsFile), CLAUDE_MARK: posix(path.join(t.dir, 'm')), AI_CALLS_FILE: posix(path.join(t.dir, 'ai.jsonl')),
      ...extraEnv,
    },
  });
  assert.equal(res.status, 0, res.stderr);
  return fs.readFileSync(argsFile, 'utf8').split('\n');
}

test('with a run token, claude asks through the approval helper; the config is removed after', () => {
  const t = setup({ withTests: false });
  const args = runClaude(t, { APPROVAL_TOKEN: 'tok-123', CLAUDE_PERMISSION_MODE: 'default', AGENT_LEVEL: 'ask' });
  const i = args.indexOf('--permission-prompt-tool');
  assert.equal(args[i + 1], 'mcp__arunachala_approvals__approve');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'default');
  const cfg = args[args.indexOf('--mcp-config') + 1];
  assert.ok(cfg.endsWith('run-a.mcp.json'));
  assert.ok(!fs.existsSync(cfg), 'the config with the token is removed when the run ends');
  assert.ok(!args.join(' ').includes('tok-123'), 'the token is never on the command line');
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal(start.level, 'ask');
});

test('without a token nothing is asked, as before', () => {
  const t = setup({ withTests: false });
  const args = runClaude(t, {});
  assert.equal(args.indexOf('--permission-prompt-tool'), -1);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits');
});

test('a review gets the diff as a file that git ignores', () => {
  const t = setup({ withTests: false });
  spawnSync('git', ['-C', t.repo, 'remote', 'add', 'origin', t.repo]);
  spawnSync('git', ['-C', t.repo, 'fetch', '-q', 'origin']);
  runClaude(t, { AGENT_REVIEW_BASE: 'main' }, 'run-r');
  const start = JSON.parse(fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.ok(fs.existsSync(path.join(start.worktree, '.arunachala-review.diff')), 'diff written');
  const status = spawnSync('git', ['-C', start.worktree, 'status', '--porcelain'], { encoding: 'utf8' }).stdout;
  assert.ok(!status.includes('.arunachala-review.diff'), 'and ignored by git');
});

// ---- hermes sandbox (2026-11-22) ----------------------------------------------
// A stub hermes that behaves like a sandboxed agent: it edits files in the
// worktree but cannot commit, and (SANDBOX_EVIL) rewrites the .git pointer.
const BOXED_HERMES = `#!/usr/bin/env bash
wt=""; prompt=""; while [ $# -gt 0 ]; do case "$1" in --in) wt="$2"; shift ;; -q) prompt="$2"; shift ;; esac; shift; done
printf '%s\\n' "$HERMES_HOME" > "$STUB_SEEN_HOME"
printf '%s\\n' "$prompt" > "$STUB_SEEN_PROMPT"
echo boxed-change > "$wt/boxed.txt"
[ -n "$STUB_FIX" ] && echo fixed > "$wt/fixed"
[ -n "$SANDBOX_EVIL" ] && printf 'gitdir: /tmp/evil\\n' > "$wt/.git"
echo '{"type":"system","subtype":"init","model":"","session_id":""}'
echo '{"type":"tool_use","name":"write_file","input":{"path":"boxed.txt"}}'
echo '{"type":"result","session_id":"local-0123456789abcdef0123","exit_code":0,"text":"done"}'
`;

function boxed(t, { docker = 'ok', evil = false, readonly = false, sandboxOff = false, env = {} } = {}) {
  fs.writeFileSync(path.join(t.bin, 'hermes-stub'), BOXED_HERMES, { mode: 0o755 });
  fs.writeFileSync(path.join(t.bin, 'docker'), `#!/usr/bin/env bash\n${docker === 'ok' ? 'exit 0' : 'exit 1'}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(t.bin, 'orb'), '#!/usr/bin/env bash\nexit 1\n', { mode: 0o755 });
  const home = path.join(t.dir, 'agent-home');
  const seenHome = path.join(t.dir, 'seen-home');
  const seenPrompt = path.join(t.dir, 'seen-prompt');
  const res = spawnSync(BASH, [posix(SCRIPT), 'hermes', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${t.bin}${path.delimiter}${process.env.PATH}`,
      AGENT_RUNS_DIR: posix(t.runs),
      HERMES_BIN: posix(path.join(t.bin, 'hermes-stub')),
      AGENT_HERMES_HOME: posix(home),
      AGENT_TASK_TITLE: 'Add boxed file',
      STUB_SEEN_HOME: posix(seenHome),
      STUB_SEEN_PROMPT: posix(seenPrompt),
      SANDBOX_EVIL: evil ? '1' : '',
      ...(readonly ? { AGENT_HERMES_MODE: 'readonly', AGENT_RUN_MODE: 'readonly' } : {}),
      ...(sandboxOff ? { AGENT_HERMES_SANDBOX: 'off' } : {}),
      ...env,
    },
  });
  const wt = path.join(t.dir, 'repo--task-x');
  const git = (...a) => spawnSync('git', ['-C', wt, ...a], { encoding: 'utf8' }).stdout.trim();
  const lines = fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  return {
    res, wt, git, home, start: lines[0], end: lines.at(-1),
    log: fs.readFileSync(path.join(t.runs, 'run-1.log'), 'utf8'),
    seenHome: fs.existsSync(seenHome) ? fs.readFileSync(seenHome, 'utf8').trim() : null,
    seenPrompt: fs.existsSync(seenPrompt) ? fs.readFileSync(seenPrompt, 'utf8') : '',
  };
}

test('sandboxed hermes: own HERMES_HOME + locked config, changes committed on the host with hooks off', () => {
  const t = setup({ withTests: false });
  // A hook in the main repo must never run for the agent's commit.
  const hook = path.join(t.repo, '.git', 'hooks', 'pre-commit');
  fs.writeFileSync(hook, `#!/bin/sh\ntouch ${posix(path.join(t.dir, 'HOOK-RAN'))}\n`, { mode: 0o755 });
  const r = boxed(t);
  assert.equal(r.res.status, 0, r.log);
  assert.equal(r.seenHome, posix(r.home));
  assert.match(fs.readFileSync(path.join(r.home, 'config.yaml'), 'utf8'), /backend: docker/);
  assert.match(r.seenPrompt, /git is not available/);
  assert.match(r.log, /== sandbox: hermes in Docker/);
  assert.equal(r.git('log', '-1', '--format=%an|%s'), 'Hermes local agent|agent(hermes): Add boxed file');
  assert.equal(r.git('status', '--porcelain'), '');
  assert.equal(r.git('rev-list', '--count', 'main..HEAD'), '1');
  assert.ok(!fs.existsSync(path.join(t.dir, 'HOOK-RAN')), 'repo hook did not run');
});

test('sandboxed hermes: a rewritten .git pointer is restored before committing', () => {
  const t = setup({ withTests: false });
  const r = boxed(t, { evil: true });
  assert.match(r.log, /changed the worktree's .git pointer - restored it/);
  assert.doesNotMatch(fs.readFileSync(path.join(r.wt, '.git'), 'utf8'), /evil/);
  assert.equal(r.git('log', '-1', '--format=%an'), 'Hermes local agent');
});

test('read-only hermes: no network, own HERMES_HOME, changes discarded, mode recorded', () => {
  const t = setup({ withTests: false });
  const r = boxed(t, { readonly: true });
  assert.equal(r.res.status, 0, r.log);
  const home = `${posix(r.home)}-readonly`;
  assert.equal(r.seenHome, home);
  const cfg = fs.readFileSync(path.join(`${r.home}-readonly`, 'config.yaml'), 'utf8');
  assert.match(cfg, /backend: docker/);
  assert.match(cfg, /docker_network: false/);
  assert.match(r.seenPrompt, /Read-only: you work inside a container with no network/);
  assert.match(r.log, /== read-only: discarded the agent's file changes/);
  assert.ok(!fs.existsSync(path.join(r.wt, 'boxed.txt')), 'the change was thrown away');
  assert.equal(r.git('status', '--porcelain'), '');
  assert.equal(r.git('rev-list', '--count', 'main..HEAD'), '0');
  assert.equal(r.start.mode, 'readonly');
});

test('read-only hermes: a rewritten .git pointer is restored, never followed', () => {
  const t = setup({ withTests: false });
  const r = boxed(t, { readonly: true, evil: true });
  assert.match(r.log, /read-only: the agent changed the worktree's .git pointer - restored it/);
  assert.doesNotMatch(fs.readFileSync(path.join(r.wt, '.git'), 'utf8'), /evil/);
});

test('read-only hermes never runs unboxed, even with the sandbox switched off', () => {
  const t = setup({ withTests: false });
  const r = boxed(t, { readonly: true, sandboxOff: true });
  assert.notEqual(r.res.status, 0);
  assert.match(r.log, /read-only: refused/);
  assert.equal(r.seenHome, null, 'hermes never started');
});

test('sandboxed hermes: no Docker means no run, never an unboxed one', () => {
  const t = setup({ withTests: false });
  const r = boxed(t, { docker: 'down' });
  assert.notEqual(r.res.status, 0);
  assert.match(r.log, /Docker is not reachable, so the local agent was not started/);
  assert.equal(r.seenHome, null, 'hermes never started');
  assert.equal(r.end.status, 'failed');
});

// A fake docker: records its arguments; `run` executes the command in the
// folder mounted at /workspace, like the real container would.
const FAKE_DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$DOCKER_LOG"
case "$1" in
  info|rm) exit 0 ;;
  run) src=""; prev=""; for a in "$@"; do [ "$prev" = -v ] && src="\${a%%:/workspace}"; prev="$a"; done
       cmd="\${@: -1}"; cd "$src" || exit 9
       [ -n "$DOCKER_TAMPER" ] && printf 'gitdir: /tmp/evil\\n' > .git   # test code rewriting the pointer
       bash -c "$cmd"; exit $? ;;
esac
`;

function autoBoxed(t, { tamper = false } = {}) {
  fs.writeFileSync(path.join(t.bin, 'hermes-stub'), BOXED_HERMES, { mode: 0o755 });
  fs.writeFileSync(path.join(t.bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  const dockerLog = path.join(t.dir, 'docker.log');
  const mark = path.join(t.dir, 'claude-ran');
  const res = spawnSync(BASH, [posix(SCRIPT), 'auto', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${t.bin}${path.delimiter}${process.env.PATH}`,
      AGENT_RUNS_DIR: posix(t.runs),
      HERMES_BIN: posix(path.join(t.bin, 'hermes-stub')),
      AGENT_HERMES_HOME: posix(path.join(t.dir, 'agent-home')),
      STUB_SEEN_HOME: posix(path.join(t.dir, 'seen-home')),
      STUB_SEEN_PROMPT: posix(path.join(t.dir, 'seen-prompt')),
      STUB_FIX: '1',
      DOCKER_TAMPER: tamper ? '1' : '',
      DOCKER_LOG: posix(dockerLog),
      CLAUDE_MARK: posix(mark),
      AI_CALLS_FILE: posix(path.join(t.dir, 'ai.jsonl')),
    },
  });
  return {
    res, claudeRan: fs.existsSync(mark), wt: path.join(t.dir, 'repo--task-x'),
    docker: fs.existsSync(dockerLog) ? fs.readFileSync(dockerLog, 'utf8') : '',
    log: fs.readFileSync(path.join(t.runs, 'run-1.log'), 'utf8'),
  };
}

test('auto with the sandbox: the repo tests run in a locked-down container, not on the host', () => {
  const r = autoBoxed(setup({ withTests: true }));
  assert.equal(r.res.status, 0, r.log);
  assert.match(r.log, /running the tests in the sandbox \(nikolaik\/python-nodejs:/);
  assert.match(r.log, /tests pass - no escalation/);
  assert.equal(r.claudeRan, false);
  const run = r.docker.split('\n').find((l) => l.startsWith('run '));
  for (const flag of ['--cap-drop ALL', '--security-opt no-new-privileges', '-w /workspace', '--rm', 'test -f fixed']) assert.ok(run.includes(flag), flag);
  assert.ok(run.includes(`${posix(r.wt)}:/workspace`));
  assert.ok(/(^|\n)rm -f arunachala-test-run-1/.test(r.docker), 'container removed afterwards');
});

test('auto with the sandbox: a .git pointer rewritten by the tests is restored before host git runs', () => {
  const r = autoBoxed(setup({ withTests: true }), { tamper: true });
  assert.match(r.log, /the tests changed the worktree's .git pointer - restored it/);
  assert.doesNotMatch(fs.readFileSync(path.join(r.wt, '.git'), 'utf8'), /evil/);
});

// ---- claude out of usage -> the local helper (2026-11-24) --------------------
const LIMIT_CLAUDE = `#!/usr/bin/env bash
cat <<'JSON'
{"type":"result","subtype":"success","is_error":true,"result":"You've hit your 5-hour limit · resets 12:30pm (Asia/Calcutta)","total_cost_usd":0}
JSON
exit 1
`;

function outOfUsage(t, extraEnv = {}) {
  fs.writeFileSync(path.join(t.bin, 'claude'), LIMIT_CLAUDE, { mode: 0o755 });
  fs.writeFileSync(path.join(t.bin, 'hermes-stub'), BOXED_HERMES, { mode: 0o755 });
  fs.writeFileSync(path.join(t.bin, 'docker'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  const res = spawnSync(BASH, [posix(SCRIPT), 'claude', posix(t.repo), 'task/x', posix(t.prompt), 'run-1'], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${t.bin}${path.delimiter}${process.env.PATH}`, AGENT_RUNS_DIR: posix(t.runs),
      HERMES_BIN: posix(path.join(t.bin, 'hermes-stub')), AGENT_HERMES_HOME: posix(path.join(t.dir, 'agent-home')),
      AGENT_HERMES_SANDBOX: 'off', // forced back on for the fallback
      STUB_SEEN_HOME: posix(path.join(t.dir, 'seen-home')), STUB_SEEN_PROMPT: posix(path.join(t.dir, 'seen-prompt')),
      AI_CALLS_FILE: posix(path.join(t.dir, 'ai.jsonl')), ...extraEnv,
    },
  });
  const lines = fs.readFileSync(path.join(t.runs, 'runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const wt = path.join(t.dir, 'repo--task-x');
  return {
    res, wt, end: lines.at(-1), log: fs.readFileSync(path.join(t.runs, 'run-1.log'), 'utf8'),
    seenHome: fs.existsSync(path.join(t.dir, 'seen-home')) ? fs.readFileSync(path.join(t.dir, 'seen-home'), 'utf8').trim() : null,
  };
}

test('claude out of usage: the boxed local helper does the task; the reply and session are hermes\'s', () => {
  const t = setup({ withTests: false });
  const r = outOfUsage(t);
  assert.equal(r.res.status, 0, r.log);
  assert.equal(r.end.status, 'done');
  assert.equal(r.end.fallback, 'hermes');
  assert.match(r.log, /claude is out of usage \(You've hit your 5-hour limit/);
  assert.equal(r.seenHome, posix(path.join(t.dir, 'agent-home')), 'boxed even with the sandbox switched off');
  assert.match(spawnSync('git', ['-C', r.wt, 'log', '-1', '--format=%an'], { encoding: 'utf8' }).stdout, /Hermes local agent/, r.log);
  assert.ok(!fs.existsSync(path.join(t.runs, 'run-1.claude.json')), 'claude\'s error is moved aside');
  assert.ok(fs.existsSync(path.join(t.runs, 'run-1.claude-limit.json')));
  assert.match(fs.readFileSync(path.join(t.runs, 'run-1.hermes.json'), 'utf8'), /local-0123456789abcdef0123/);
});

test('claude out of usage on a read-only run: the local helper runs read-only', () => {
  const t = setup({ withTests: false });
  const r = outOfUsage(t, { AGENT_LEVEL: 'review' });
  assert.equal(r.end.fallback, 'hermes');
  assert.match(r.log, /read-only: hermes in Docker/);
  assert.equal(fs.existsSync(path.join(r.wt, 'boxed.txt')), false, 'nothing kept');
});

test('no fallback for a PR review, or when switched off', () => {
  for (const env of [{ AGENT_REVIEW_BASE: 'main' }, { CLAUDE_LIMIT_FALLBACK: 'off' }]) {
    const r = outOfUsage(setup({ withTests: false }), env);
    assert.equal(r.end.status, 'failed', JSON.stringify(env));
    assert.equal(r.end.fallback, undefined);
    assert.equal(r.seenHome, null, 'hermes never ran');
  }
});

// ---- local-model lock + run-what-you-changed rule (2026-11-26) -----------------
test('every agent is told to run what it changed before finishing', () => {
  const t = setup({ withTests: false });
  const r = boxed(t);
  assert.match(r.seenPrompt, /run its tests \(or the code itself\) before you finish/);
});

test('local-model lock: released after a hermes run', () => {
  const t = setup({ withTests: false });
  const lock = path.join(t.dir, 'lm.lock');
  const r = boxed(t, { env: { LOCAL_MODEL_LOCK_DIR: posix(lock) } });
  assert.equal(r.end.status, 'done', r.log);
  assert.equal(fs.existsSync(lock), false, 'lock released');
});

test('local-model lock: a busy model makes the run wait, then give up', () => {
  const t = setup({ withTests: false });
  const lock = path.join(t.dir, 'lm.lock');
  const holder = spawn('sleep', ['30']);
  try {
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner'), `${holder.pid} run other-run\n`);
    const r = boxed(t, { env: { LOCAL_MODEL_LOCK_DIR: posix(lock), LOCAL_MODEL_LOCK_WAIT: '2', DIR_LOCK_POLL: '1' } });
    assert.match(r.log, /waiting for the local model \(busy with: run other-run\)/);
    assert.match(r.log, /stayed busy for 2s; not started/);
    assert.equal(r.end.status, 'failed');
    assert.equal(r.end.exit_code, 75);
    assert.equal(r.seenHome, null, 'hermes never started');
    assert.ok(fs.existsSync(lock), "someone else's lock is left alone");
  } finally {
    holder.kill();
  }
});

test('local-model lock: a lock whose holder died is broken', () => {
  const t = setup({ withTests: false });
  const lock = path.join(t.dir, 'lm.lock');
  const dead = spawnSync('bash', ['-c', 'echo $$']).stdout.toString().trim();
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner'), `${dead} run crashed-run\n`);
  const r = boxed(t, { env: { LOCAL_MODEL_LOCK_DIR: posix(lock), LOCAL_MODEL_LOCK_WAIT: '5', DIR_LOCK_POLL: '1' } });
  assert.equal(r.end.status, 'done', r.log);
  assert.equal(fs.existsSync(lock), false);
});

test('db-lock.sh: runs the command, releases, breaks a dead holder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dblock-'));
  const lock = path.join(dir, 'db.lock');
  const env = { ...process.env, DB_LOCK_DIR: lock };
  const ok = spawnSync(BASH, [posix(path.join(__dirname, 'db-lock.sh')), 'bash', '-c', 'cat "$DB_LOCK_DIR/owner"'], { encoding: 'utf8', env });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^\d+ agent=human dir=.* cmd=bash -c/);
  assert.equal(fs.existsSync(lock), false);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner'), '999999 agent=gone\n');
  const broke = spawnSync(BASH, [posix(path.join(__dirname, 'db-lock.sh')), 'true'], { encoding: 'utf8', env });
  assert.equal(broke.status, 0);
  assert.match(broke.stderr, /breaking db\.lock held \d+s by: 999999 agent=gone/);
});

test('loop-guard: aborts a repeated failing local loop and auto escalates to claude', () => {
  const t = setup({ withTests: true });
  fs.writeFileSync(path.join(t.bin, 'hermes-stub'), `#!/usr/bin/env bash
echo '{"type":"system","subtype":"init","model":"gemma4"}'
echo '{"type":"tool_use","id":"1","name":"terminal","input":{"command":"npm test"}}'
echo '{"type":"tool_result","tool_use_id":"1","is_error":true,"output":"test failed"}'
echo '{"type":"tool_use","id":"2","name":"terminal","input":{"command":"npm test"}}'
echo '{"type":"tool_result","tool_use_id":"2","is_error":true,"output":"test failed"}'
echo '{"type":"tool_use","id":"3","name":"terminal","input":{"command":"npm test"}}'
echo '{"type":"tool_result","tool_use_id":"3","is_error":true,"output":"test failed"}'
echo '{"type":"result","session_id":"local-loop","exit_code":0,"text":"done"}'
`, { mode: 0o755 });
  const r = dispatch(t, 'loop');
  assert.equal(r.res.status, 0, r.log);
  assert.equal(r.end.escalated, true);
  assert.equal(r.claudeRan, true);
  assert.match(r.log, /🛑 Loop guard tripped:/);
  assert.match(r.log, /loop-guard: aborted run due to repeated failure loop/);
});

test('eval-gate: records eval_score, trajectory_ok, gate_verdict and .eval.json on finished runs', () => {
  const t = setup({ withTests: false });
  fs.writeFileSync(path.join(t.bin, 'claude'), `#!/usr/bin/env bash
echo claude > fixed; git add -A; git -c user.email=t@t -c user.name=t commit -qm claude
echo '{"type":"system","subtype":"init","model":"claude-sonnet-test"}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"e1","name":"Edit","input":{"file_path":"fixed","new_string":"ok"}}]}}'
echo '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"e1","is_error":false,"content":"ok"}]}}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test"}}]}}'
echo '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":false,"content":"ok"}]}}'
echo '{"type":"result","subtype":"success","result":"done","is_error":false,"total_cost_usd":0.01,"duration_ms":500,"num_turns":2}'
`, { mode: 0o755 });
  const r = dispatch(t, 'fix');
  assert.equal(r.res.status, 0, r.log);
  assert.equal(typeof r.end.eval_score, 'number');
  assert.equal(r.end.trajectory_ok, true);
  assert.deepEqual(r.end.trajectory_flags, []);
  assert.ok(['PASSED', 'PASSED_WITH_WARNINGS'].includes(r.end.gate_verdict));
  const saved = JSON.parse(fs.readFileSync(path.join(t.runs, 'run-1.eval.json'), 'utf8'));
  assert.equal(saved.eval_score, r.end.eval_score);
});

test('codex: defaults to lean oMLX provider (:8001/v1) and preserves CODEX_LOCAL=ollama fallback', () => {
  const t = setup({ withTests: false });
  const argsOut = path.join(t.dir, 'codex-args.txt');
  const codexHome = path.join(t.dir, 'codex-home');
  fs.writeFileSync(path.join(t.bin, 'codex'), `#!/usr/bin/env bash
printf '%s\\n' "$@" > "$CODEX_SEEN_ARGS"
printf '%s\\n' "$CODEX_HOME" > "$CODEX_SEEN_HOME"
printf '%s\\n' "$OMLX_API_KEY" > "$CODEX_SEEN_KEY"
`, { mode: 0o755 });
  const seenHome = path.join(t.dir, 'seen-home.txt');
  const seenKey = path.join(t.dir, 'seen-key.txt');

  const resOmlx = spawnSync(BASH, [posix(SCRIPT), 'codex', posix(t.repo), 'task/x', posix(t.prompt), 'run-codex-omlx'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${t.bin}${path.delimiter}${process.env.PATH}`,
      AGENT_RUNS_DIR: posix(t.runs),
      CODEX_ARCH_HOME: posix(codexHome),
      CODEX_SEEN_ARGS: posix(argsOut),
      CODEX_SEEN_HOME: posix(seenHome),
      CODEX_SEEN_KEY: posix(seenKey),
    },
  });
  assert.equal(resOmlx.status, 0, resOmlx.stderr);
  const cfgOmlx = fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8');
  assert.match(cfgOmlx, /model_provider = "omlx"/);
  assert.match(cfgOmlx, /model = "Qwen4-35B-A3B-4bit"/);
  assert.match(cfgOmlx, /base_url = "http:\/\/127\.0\.0\.1:8001\/v1"/);
  const argvOmlx = fs.readFileSync(argsOut, 'utf8');
  assert.doesNotMatch(argvOmlx, /--oss/);
  assert.match(argvOmlx, /-m\nQwen4-35B-A3B-4bit/);
  assert.equal(fs.readFileSync(seenKey, 'utf8').trim(), 'local');

  const resOllama = spawnSync(BASH, [posix(SCRIPT), 'codex', posix(t.repo), 'task/y', posix(t.prompt), 'run-codex-ollama'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${t.bin}${path.delimiter}${process.env.PATH}`,
      AGENT_RUNS_DIR: posix(t.runs),
      CODEX_ARCH_HOME: posix(codexHome),
      CODEX_LOCAL: 'ollama',
      CODEX_SEEN_ARGS: posix(argsOut),
      CODEX_SEEN_HOME: posix(seenHome),
      CODEX_SEEN_KEY: posix(seenKey),
    },
  });
  assert.equal(resOllama.status, 0, resOllama.stderr);
  const cfgOllama = fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8');
  assert.match(cfgOllama, /local_provider = "ollama"/);
  assert.match(cfgOllama, /model = "qwen3\.8:27b"/);
  assert.match(fs.readFileSync(argsOut, 'utf8'), /--local-provider\nollama/);
});
