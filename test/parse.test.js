import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isExposed, parseEtime, parseLsof, parseLsofCwd, parseNetstat, parsePs, parseSs, splitHostPort, tokenize,
} from '../src/parse.js';

test('splitHostPort handles IPv4, IPv6, wildcards and zone ids', () => {
  assert.deepEqual(splitHostPort('127.0.0.1:3000'), { host: '127.0.0.1', port: 3000 });
  assert.deepEqual(splitHostPort('[::1]:5173'), { host: '::1', port: 5173 });
  assert.deepEqual(splitHostPort('*:8080'), { host: '0.0.0.0', port: 8080 });
  assert.deepEqual(splitHostPort('[::]:80'), { host: '::', port: 80 });
  assert.deepEqual(splitHostPort('127.0.0.53%lo:53'), { host: '127.0.0.53', port: 53 });
  assert.equal(splitHostPort('nonsense'), null);
  assert.equal(splitHostPort('host:99999'), null);
});

test('isExposed', () => {
  assert.equal(isExposed('0.0.0.0'), true);
  assert.equal(isExposed('::'), true);
  assert.equal(isExposed('127.0.0.1'), false);
  assert.equal(isExposed('::1'), false);
});

test('parseNetstat keeps listening sockets regardless of locale', () => {
  const out = `
활성 연결

  프로토콜  로컬 주소              외부 주소              상태            PID
  TCP    0.0.0.0:3000           0.0.0.0:0              수신 대기       1234
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       5678
  TCP    127.0.0.1:5173         127.0.0.1:50123        ESTABLISHED     5678
  TCP    [::]:3000              [::]:0                 LISTENING       1234
  UDP    0.0.0.0:5353           *:*                                    999
`;
  assert.deepEqual(parseNetstat(out), [
    { port: 3000, address: '0.0.0.0', pid: 1234 },
    { port: 5173, address: '127.0.0.1', pid: 5678 },
    { port: 3000, address: '::', pid: 1234 },
  ]);
});

test('parseLsof reads -F pcn output', () => {
  const out = ['p501', 'cnode', 'f23', 'n*:3000', 'f24', 'n[::1]:3000', 'p777', 'cpython3.12', 'f5', 'n127.0.0.1:8000', 'n127.0.0.1:8000->127.0.0.1:5000'].join('\n');
  assert.deepEqual(parseLsof(out), [
    { port: 3000, address: '0.0.0.0', pid: 501, name: 'node' },
    { port: 3000, address: '::1', pid: 501, name: 'node' },
    { port: 8000, address: '127.0.0.1', pid: 777, name: 'python3.12' },
  ]);
});

test('parseSs reads processes, including sockets without process info', () => {
  const out = `State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process
LISTEN 0      511          0.0.0.0:3000      0.0.0.0:*     users:(("node",pid=4242,fd=20))
LISTEN 0      4096   127.0.0.53%lo:53        0.0.0.0:*
LISTEN 0      128             [::]:8000         [::]:*     users:(("python3",pid=99,fd=3),("python3",pid=100,fd=3))`;
  assert.deepEqual(parseSs(out), [
    { port: 3000, address: '0.0.0.0', pid: 4242, name: 'node' },
    { port: 53, address: '127.0.0.53', pid: null, name: null },
    { port: 8000, address: '::', pid: 99, name: 'python3' },
    { port: 8000, address: '::', pid: 100, name: 'python3' },
  ]);
});

test('parseEtime', () => {
  assert.equal(parseEtime('00:42'), 42);
  assert.equal(parseEtime('12:34'), 754);
  assert.equal(parseEtime('01:02:03'), 3723);
  assert.equal(parseEtime('2-01:00:00'), 176400);
  assert.equal(parseEtime('garbage'), null);
});

test('parsePs keeps the full command', () => {
  const map = parsePs('  4242    01:05 node /home/me/app/node_modules/.bin/vite --port 5173\n   99 1-00:00:00 python3 manage.py runserver\n');
  assert.deepEqual(map.get(4242), { uptime: 65, command: 'node /home/me/app/node_modules/.bin/vite --port 5173' });
  assert.deepEqual(map.get(99), { uptime: 86400, command: 'python3 manage.py runserver' });
});

test('parseLsofCwd', () => {
  const map = parseLsofCwd('p10\nfcwd\nn/Users/me/app\np11\nfcwd\nn/tmp\n');
  assert.equal(map.get(10), '/Users/me/app');
  assert.equal(map.get(11), '/tmp');
});

test('tokenize honours quotes', () => {
  assert.deepEqual(
    tokenize('"C:\\Program Files\\nodejs\\node.exe" "C:\\my app\\server.js" --port=3000'),
    ['C:\\Program Files\\nodejs\\node.exe', 'C:\\my app\\server.js', '--port=3000'],
  );
  assert.deepEqual(tokenize(`node -e 'a b' ""`), ['node', '-e', 'a b', '']);
});
