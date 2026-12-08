'use strict';

// evals/openclaw-bin.test.js — hermetic tests for resolveOpenclawBin().
//
// The whole point of the resolver is that it does NOT depend on PATH, so the
// tests stub isFile/readDir with a virtual FS and never touch the real one.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { resolveOpenclawBin } = require('../orchestration/openclaw-bin');

// Build a virtual FS: `files` are the paths that exist as files; `dirs` maps a
// directory path to the entries readdir would return for it.
function makeFs(files = [], dirs = {}) {
  const fileSet = new Set(files);
  return {
    isFile: (p) => fileSet.has(p),
    readDir: (p) => (dirs[p] ? [...dirs[p]] : []),
  };
}

test('explicit OPENCLAW_BIN override wins over everything', () => {
  const fsStub = makeFs(['/h/.nvm/versions/node/v24.22.3/bin/openclaw'], {
    '/h/.nvm/versions/node': ['v24.22.3'],
  });
  const got = resolveOpenclawBin({
    env: { OPENCLAW_BIN: '/custom/wherever/openclaw' },
    home: '/h',
    platform: 'linux',
    ...fsStub,
  });
  assert.equal(got, '/custom/wherever/openclaw');
});

test('OPENCLAW_BIN is trimmed of surrounding whitespace', () => {
  const got = resolveOpenclawBin({
    env: { OPENCLAW_BIN: '  /custom/openclaw  ' },
    home: '/h',
    platform: 'linux',
    ...makeFs(),
  });
  assert.equal(got, '/custom/openclaw');
});

test('win32: resolves the npm global cmd under USERPROFILE', () => {
  const cmd = path.join('/u', 'AppData', 'Roaming', 'npm', 'openclaw.cmd');
  const got = resolveOpenclawBin({
    env: { USERPROFILE: '/u' },
    home: '/h',
    platform: 'win32',
    ...makeFs([cmd]),
  });
  assert.equal(got, cmd);
});

test('win32: falls back to bare openclaw when the cmd is absent', () => {
  const got = resolveOpenclawBin({
    env: { USERPROFILE: '/u' },
    home: '/h',
    platform: 'win32',
    ...makeFs([]),
  });
  assert.equal(got, 'openclaw');
});

test('non-win: prefers the newest nvm version', () => {
  const dirs = { '/h/.nvm/versions/node': ['v24.22.3', 'v20.0.0', 'node_modules'] };
  const files = [
    path.join('/h/.nvm/versions/node/v24.22.3/bin/openclaw'),
    path.join('/h/.nvm/versions/node/v20.0.0/bin/openclaw'),
  ];
  const got = resolveOpenclawBin({
    env: {},
    home: '/h',
    platform: 'linux',
    ...makeFs(files, dirs),
  });
  assert.equal(got, path.join('/h/.nvm/versions/node/v24.22.3/bin/openclaw'));
});

test('non-win: walks down to the next nvm version when the newest is missing', () => {
  const dirs = { '/h/.nvm/versions/node': ['v24.22.3', 'v20.0.0'] };
  const files = [path.join('/h/.nvm/versions/node/v20.0.0/bin/openclaw')]; // only v20 exists
  const got = resolveOpenclawBin({
    env: {},
    home: '/h',
    platform: 'linux',
    ...makeFs(files, dirs),
  });
  assert.equal(got, path.join('/h/.nvm/versions/node/v20.0.0/bin/openclaw'));
});

test('non-win: ~/.local/bin wins over the fixed dirs when no nvm', () => {
  const local = path.join('/h/.local/bin/openclaw');
  const got = resolveOpenclawBin({
    env: {},
    home: '/h',
    platform: 'linux',
    ...makeFs([local, '/opt/homebrew/bin/openclaw']),
  });
  assert.equal(got, local);
});

test('non-win: /opt/homebrew/bin is used when nvm and ~/.local are absent', () => {
  const got = resolveOpenclawBin({
    env: {},
    home: '/h',
    platform: 'darwin',
    ...makeFs(['/opt/homebrew/bin/openclaw']),
  });
  assert.equal(got, '/opt/homebrew/bin/openclaw');
});

test('non-win: /usr/local/bin is the last fixed fallback', () => {
  const got = resolveOpenclawBin({
    env: {},
    home: '/h',
    platform: 'linux',
    ...makeFs(['/usr/local/bin/openclaw']),
  });
  assert.equal(got, '/usr/local/bin/openclaw');
});

test('non-win: nothing found falls back to bare openclaw (PATH)', () => {
  const got = resolveOpenclawBin({
    env: {},
    home: '/h',
    platform: 'linux',
    ...makeFs([], {}),
  });
  assert.equal(got, 'openclaw');
});

test('env.OPERATOR_HOME sets the nvm root', () => {
  const op = '/operator';
  const dirs = { '/operator/.nvm/versions/node': ['v24.22.3'] };
  const files = [path.join('/operator/.nvm/versions/node/v24.22.3/bin/openclaw')];
  // Omit opts.home so the module falls through to env.OPERATOR_HOME.
  const got = resolveOpenclawBin({
    env: { OPERATOR_HOME: op },
    platform: 'linux',
    ...makeFs(files, dirs),
  });
  assert.equal(got, path.join('/operator/.nvm/versions/node/v24.22.3/bin/openclaw'));
});
