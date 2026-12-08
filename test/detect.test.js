import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectFramework, detectProject, findProjectRoot } from '../src/detect.js';

test('detectFramework recognises common dev servers', () => {
  const cases = [
    ['"C:\\Program Files\\nodejs\\node.exe" C:\\app\\node_modules\\next\\dist\\bin\\next dev', 'Next.js'],
    ['node /home/me/app/node_modules/.bin/../vite/bin/vite.js', 'Vite'],
    ['node /app/node_modules/astro/astro.js dev', 'Astro'],
    ['node /app/node_modules/@sveltejs/kit/svelte-kit.js', 'SvelteKit'],
    ['node /app/node_modules/react-scripts/scripts/start.js', 'React Scripts'],
    ['node /app/node_modules/@angular/cli/bin/ng serve', 'Angular'],
    ['python3 manage.py runserver 0.0.0.0:8000', 'Django'],
    ['/app/.venv/bin/python /app/.venv/bin/uvicorn main:app --reload', 'Uvicorn'],
    ['php artisan serve', 'Laravel'],
    ['C:\\Program Files\\Docker\\Docker\\resources\\com.docker.backend.exe', 'Docker'],
    ['/opt/homebrew/opt/postgresql@16/bin/postgres -D /opt/homebrew/var/postgresql@16', 'PostgreSQL'],
    ['node server.js', 'Node.js'],
    ['/usr/bin/python3 -m http.server', 'Python'],
  ];
  for (const [cmd, want] of cases) assert.equal(detectFramework(cmd), want, cmd);
  assert.equal(detectFramework('', 'redis-server'), 'Redis');
  assert.equal(detectFramework('C:\\Windows\\System32\\svchost.exe -k RPCSS', 'svchost.exe'), null);
  assert.equal(detectFramework('', ''), null);
});

test('detectProject finds the project behind node_modules, cwd and script paths', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'portpal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const web = join(root, 'web');
  mkdirSync(join(web, 'node_modules', 'vite', 'bin'), { recursive: true });
  writeFileSync(join(web, 'package.json'), JSON.stringify({ name: '@acme/web' }));

  const api = join(root, 'api');
  mkdirSync(join(api, 'src'), { recursive: true });
  writeFileSync(join(api, 'pyproject.toml'), '');
  writeFileSync(join(api, 'src', 'main.py'), '');

  const viteCmd = `"/usr/local/bin/node" "${join(web, 'node_modules', 'vite', 'bin', 'vite.js')}"`;
  assert.deepEqual(detectProject({ command: viteCmd }), { name: '@acme/web', path: web });

  assert.deepEqual(detectProject({ command: 'python3 -m uvicorn main:app', cwd: join(api, 'src') }), { name: 'api', path: api });
  assert.deepEqual(detectProject({ command: `python3 "${join(api, 'src', 'main.py')}"` }), { name: 'api', path: api });
  assert.deepEqual(detectProject({ command: 'python3 src/main.py', cwd: api }), { name: 'api', path: api });

  assert.equal(detectProject({ command: 'C:\\Windows\\System32\\svchost.exe -k netsvcs' }), null);
  assert.equal(detectProject({ command: '' }), null);
});

test('findProjectRoot ignores dependency folders', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'portpal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, 'app');
  const dep = join(app, 'node_modules', 'some-dep', 'lib');
  mkdirSync(dep, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{}');
  writeFileSync(join(app, 'node_modules', 'some-dep', 'package.json'), '{}');
  assert.equal(findProjectRoot(dep), app);
});
