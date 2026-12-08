import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatUptime, stripAnsi, table, truncate, width } from '../src/format.js';

test('width counts wide characters as two columns', () => {
  assert.equal(width('abc'), 3);
  assert.equal(width('프로젝트'), 8);
  assert.equal(width('\x1b[31mred\x1b[0m'), 3);
});

test('truncate respects display width', () => {
  assert.equal(truncate('hello', 10), 'hello');
  assert.equal(truncate('hello world', 6), 'hello…');
  assert.equal(width(truncate('한국어프로젝트', 7)), 7);
});

test('formatUptime', () => {
  assert.equal(formatUptime(null), '-');
  assert.equal(formatUptime(42), '42s');
  assert.equal(formatUptime(600), '10m');
  assert.equal(formatUptime(3 * 3600 + 120), '3h 2m');
  assert.equal(formatUptime(2 * 86400 + 5 * 3600), '2d 5h');
});

test('table fits the terminal width', () => {
  const rows = [
    { port: 3000, framework: 'Next.js', process: 'node', project: 'a-very-long-project-name-that-goes-on-and-on', pid: 1234, uptime: 90, exposed: true },
    { port: 5173, framework: null, process: 'python', project: null, pid: 99, uptime: null, exposed: false },
  ];
  for (const cols of [60, 80, 120]) {
    const t = table(rows, cols);
    for (const line of [t.header, ...t.plain]) assert.ok(width(line) < cols, `${cols}: ${line}`);
    assert.equal(stripAnsi(t.lines[0]), t.plain[0]);
  }
});
