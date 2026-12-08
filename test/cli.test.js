import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, parsePort, UsageError } from '../src/cli.js';

const bin = fileURLToPath(new URL('../bin/portpal.js', import.meta.url));

test('parseArgs splits command, arguments and flags in any order', () => {
  assert.deepEqual(parseArgs([]), {
    command: null, args: [], flags: { all: false, json: false, force: false, help: false, version: false },
  });
  const p = parseArgs(['kill', '-f', '3000', '--all', '5173', '-y']);
  assert.equal(p.command, 'kill');
  assert.deepEqual(p.args, ['3000', '5173']);
  assert.equal(p.flags.force, true);
  assert.equal(p.flags.all, true);
  assert.equal(parseArgs(['--json', 'ls']).command, 'ls');
  assert.throws(() => parseArgs(['--nope']), UsageError);
});

test('parsePort', () => {
  assert.equal(parsePort('3000'), 3000);
  assert.equal(parsePort(':8080'), 8080);
  for (const bad of ['0', '65536', 'abc', '30.5', '-1', '']) {
    assert.throws(() => parsePort(bad), UsageError, bad);
  }
});

test('the binary prints its version and reports usage errors', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' }).trim(), version);

  const bad = spawnSync(process.execPath, [bin, 'kill', 'abc'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /"abc" is not a port number/);
  assert.match(bad.stderr, /portpal --help/);
});
