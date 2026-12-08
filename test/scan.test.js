// End-to-end: start a real server and check that scan() finds it on this OS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { scan } from '../src/scan.js';

const pkgName = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name;
const fixture = fileURLToPath(new URL('./fixtures/server.cjs', import.meta.url));

test('scan finds a running server, its project and framework', async (t) => {
  const child = spawn(process.execPath, [fixture], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const port = await new Promise((resolve, reject) => {
    child.stdout.once('data', (d) => resolve(Number(String(d).trim())));
    child.once('exit', (code) => reject(new Error(`fixture exited with ${code}`)));
  });

  const rows = await scan();
  const row = rows.find((r) => r.port === port);
  assert.ok(row, `port ${port} not found in ${JSON.stringify(rows.map((r) => r.port))}`);
  assert.equal(row.pid, child.pid);
  assert.equal(row.framework, 'Node.js');
  assert.equal(row.project, pkgName);
  assert.equal(row.exposed, false);
  assert.equal(row.url, `http://localhost:${port}`);
  assert.ok(row.uptime == null || row.uptime >= 0);
});
