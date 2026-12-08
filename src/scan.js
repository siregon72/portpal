import { readlink } from 'node:fs/promises';
import { basename } from 'node:path';
import { run } from './exec.js';
import {
  isExposed, parseLsof, parseLsofCwd, parseNetstat, parsePs, parseSs, tokenize,
} from './parse.js';
import { detectFramework, detectProject } from './detect.js';

const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';

// A PID's command line, start time, cwd and project never change while it
// lives, so refreshes only pay for processes we have not seen yet.
const processCache = new Map(); // pid → { name, command, created, cwd }
const projectCache = new Map(); // pid → { name, path } | null

/**
 * @typedef {object} Row
 * @property {number} port
 * @property {string} address     bound address, e.g. 127.0.0.1 or 0.0.0.0
 * @property {boolean} exposed     reachable from other machines
 * @property {number|null} pid
 * @property {string|null} process  executable name without .exe
 * @property {string|null} framework
 * @property {string|null} project
 * @property {string|null} projectPath
 * @property {number|null} uptime   seconds
 * @property {string} command
 * @property {string} url
 */

/**
 * Everything listening on a TCP port, one row per (process, port).
 * @param {{ all?: boolean }} opts  all=false keeps only ports that look like dev servers.
 * @returns {Promise<Row[]>}
 */
export async function scan({ all = false } = {}) {
  const sockets = await listSockets();
  const pids = [...new Set(sockets.map((s) => s.pid).filter((p) => p != null))];
  await (isWindows ? loadWindowsInfo(pids) : loadUnixInfo(pids));
  forgetExcept(new Set(pids));

  const rows = new Map();
  for (const s of sockets) {
    const key = `${s.pid}:${s.port}`;
    const prev = rows.get(key);
    if (prev) {
      // Same process on IPv4 and IPv6: one row, prefer the IPv4 address for display.
      prev.exposed ||= isExposed(s.address);
      if (prev.address.includes(':') && !s.address.includes(':')) prev.address = s.address;
    } else {
      rows.set(key, toRow(s));
    }
  }

  return [...rows.values()]
    .filter((r) => all || isDevServer(r))
    .sort((a, b) => a.port - b.port || (a.pid ?? 0) - (b.pid ?? 0));
}

/** A port counts as a dev server when we recognise the tool or the project behind it. */
export function isDevServer(row) {
  return Boolean(row.framework || row.project);
}

function toRow(socket) {
  const { port, address, pid } = socket;
  const info = processCache.get(pid) ?? {};
  const name = (socket.name || info.name || '').replace(/\.exe$/i, '') || null;
  const command = info.command || '';
  const project = projectFor(pid, command, info.cwd);
  return {
    port,
    address,
    exposed: isExposed(address),
    pid,
    process: name,
    framework: detectFramework(command, name),
    project: project?.name ?? null,
    projectPath: project?.path ?? null,
    uptime: info.created ? Math.max(0, Math.round((Date.now() - info.created) / 1000)) : null,
    command,
    url: `http://localhost:${port}`,
  };
}

function projectFor(pid, command, cwd) {
  if (pid == null) return null;
  if (!projectCache.has(pid)) projectCache.set(pid, detectProject({ command, cwd }));
  return projectCache.get(pid);
}

function forgetExcept(alive) {
  for (const cache of [processCache, projectCache]) {
    for (const pid of cache.keys()) if (!alive.has(pid)) cache.delete(pid);
  }
}

async function listSockets() {
  if (isWindows) {
    const r = await run('netstat', ['-ano']);
    if (r.missing) throw new Error('netstat was not found.');
    return parseNetstat(r.stdout);
  }
  if (isLinux) {
    const r = await run('ss', ['-ltnp']);
    if (!r.missing && r.stdout.trim()) return parseSs(r.stdout);
  }
  const r = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn']);
  if (r.missing) throw new Error('portpal needs `lsof` (or `ss` on Linux). Please install it and try again.');
  return parseLsof(r.stdout);
}

const WINDOWS_SYSTEM = { 0: 'System Idle Process', 4: 'System' };

/** Windows: name, command line and start time of new PIDs, via one PowerShell call. */
async function loadWindowsInfo(pids) {
  for (const [pid, name] of Object.entries(WINDOWS_SYSTEM)) {
    processCache.set(Number(pid), { name, command: '', created: null, cwd: null });
  }
  const todo = pids.filter((p) => !processCache.has(p));
  if (!todo.length) return;

  const filter = todo.map((p) => `ProcessId=${p}`).join(' OR ');
  const script = [
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    `$r = Get-CimInstance Win32_Process -Filter "${filter}" | ForEach-Object {`,
    '  [pscustomobject]@{ pid=[int]$_.ProcessId; name=$_.Name; cmd=$_.CommandLine;',
    "    created=$(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null }) } }",
    'ConvertTo-Json -InputObject @($r) -Compress',
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]);

  let list = [];
  try {
    list = JSON.parse(r.stdout.trim() || '[]');
  } catch {
    // PowerShell unavailable or blocked: fall back to bare PIDs.
  }
  for (const p of list) {
    processCache.set(p.pid, { name: p.name, command: p.cmd || '', created: p.created ? Date.parse(p.created) : null, cwd: null });
  }
  // Remember misses too (e.g. a process that just exited) so we do not retry every refresh.
  for (const p of todo) if (!processCache.has(p)) processCache.set(p, { name: null, command: '', created: null, cwd: null });
}

/** macOS / Linux: `ps` for command and uptime, plus each process's working directory. */
async function loadUnixInfo(pids) {
  if (!pids.length) return;
  const ps = parsePs((await run('ps', ['-ww', '-o', 'pid=,etime=,command=', '-p', pids.join(',')])).stdout);
  const cwds = await workingDirs(pids.filter((p) => !processCache.has(p)));
  const now = Date.now();

  for (const pid of pids) {
    const info = ps.get(pid);
    const command = info?.command ?? '';
    const cached = processCache.get(pid);
    processCache.set(pid, {
      name: command ? basename(tokenize(command)[0] || '') : null,
      command,
      // ps reports elapsed time; store a start time so uptime keeps ticking like on Windows.
      created: info?.uptime != null ? now - info.uptime * 1000 : null,
      cwd: cached ? cached.cwd : (cwds.get(pid) ?? null),
    });
  }
}

async function workingDirs(pids) {
  const out = new Map();
  if (!pids.length) return out;
  if (isLinux) {
    await Promise.all(pids.map(async (p) => out.set(p, await readlink(`/proc/${p}/cwd`).catch(() => null))));
    return out;
  }
  return parseLsofCwd((await run('lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn'])).stdout);
}
