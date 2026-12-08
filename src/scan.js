import { readlink } from 'node:fs/promises';
import { basename } from 'node:path';
import { run } from './exec.js';
import {
  isExposed, parseLsof, parseLsofCwd, parseNetstat, parsePs, parseSs, tokenize,
} from './parse.js';
import { detectFramework, detectProject } from './detect.js';

const platform = process.platform;

// Per-PID caches: a PID's command line, start time and project never change
// while it lives, so refreshes only pay for processes we have not seen yet.
const winInfoCache = new Map();
const cwdCache = new Map();
const projectCache = new Map();

async function listSockets() {
  if (platform === 'win32') {
    const r = await run('netstat', ['-ano', '-p', 'TCP']);
    const r6 = await run('netstat', ['-ano', '-p', 'TCPv6']);
    if (r.missing) throw new Error('netstat was not found.');
    return [...parseNetstat(r.stdout), ...parseNetstat(r6.stdout)];
  }
  if (platform === 'linux') {
    const r = await run('ss', ['-ltnp']);
    if (!r.missing && r.stdout.trim()) return parseSs(r.stdout);
  }
  const r = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn']);
  if (r.missing) throw new Error('portpal needs `lsof` (or `ss` on Linux). Please install it and try again.');
  return parseLsof(r.stdout);
}

/** Windows: name, command line and start time for each PID, via one PowerShell call. */
async function windowsInfo(pids) {
  const todo = pids.filter((p) => p > 4 && !winInfoCache.has(p));
  if (todo.length) {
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
      list = [];
    }
    for (const p of list) {
      winInfoCache.set(p.pid, { name: p.name, command: p.cmd || '', created: p.created ? Date.parse(p.created) : null });
    }
    // Remember failures too (e.g. a process that just exited) so we do not retry every refresh.
    for (const p of todo) if (!winInfoCache.has(p)) winInfoCache.set(p, { name: null, command: '', created: null });
  }
  const now = Date.now();
  const out = new Map();
  for (const pid of pids) {
    if (pid === 0) out.set(pid, { name: 'System Idle Process', command: '', uptime: null });
    else if (pid === 4) out.set(pid, { name: 'System', command: '', uptime: null });
    else {
      const i = winInfoCache.get(pid);
      out.set(pid, { name: i.name, command: i.command, uptime: i.created ? Math.max(0, Math.round((now - i.created) / 1000)) : null });
    }
  }
  return out;
}

async function unixInfo(pids) {
  const out = new Map();
  if (!pids.length) return out;
  const ps = parsePs((await run('ps', ['-ww', '-o', 'pid=,etime=,command=', '-p', pids.join(',')])).stdout);

  const needCwd = pids.filter((p) => !cwdCache.has(p));
  if (needCwd.length) {
    if (platform === 'linux') {
      await Promise.all(needCwd.map(async (p) => {
        cwdCache.set(p, await readlink(`/proc/${p}/cwd`).catch(() => null));
      }));
    } else {
      const cwds = parseLsofCwd((await run('lsof', ['-a', '-d', 'cwd', '-p', needCwd.join(','), '-Fpn'])).stdout);
      for (const p of needCwd) cwdCache.set(p, cwds.get(p) ?? null);
    }
  }

  for (const pid of pids) {
    const info = ps.get(pid);
    const command = info?.command ?? '';
    out.set(pid, {
      name: command ? basename(tokenize(command)[0] || '') : null,
      command,
      uptime: info?.uptime ?? null,
      cwd: cwdCache.get(pid) ?? null,
    });
  }
  return out;
}

/**
 * Everything listening on a TCP port, one row per (process, port).
 * @param {{ all?: boolean }} opts  all=false hides ports that do not look like dev servers.
 */
export async function scan({ all = false } = {}) {
  const sockets = await listSockets();
  const pids = [...new Set(sockets.map((s) => s.pid).filter((p) => p != null))];
  const info = platform === 'win32' ? await windowsInfo(pids) : await unixInfo(pids);

  const byKey = new Map();
  for (const s of sockets) {
    const key = `${s.pid}:${s.port}`;
    const prev = byKey.get(key);
    if (prev) {
      prev.exposed ||= isExposed(s.address);
      if (prev.address.includes(':') && !s.address.includes(':')) prev.address = s.address;
      continue;
    }
    const i = info.get(s.pid) || {};
    const name = (s.name || i.name || '').replace(/\.exe$/i, '') || null;
    const command = i.command || '';

    let project = projectCache.get(s.pid);
    if (project === undefined) {
      project = s.pid ? detectProject({ command, cwd: i.cwd }) : null;
      if (s.pid) projectCache.set(s.pid, project);
    }

    byKey.set(key, {
      port: s.port,
      address: s.address,
      exposed: isExposed(s.address),
      pid: s.pid,
      process: name,
      framework: detectFramework(command, name),
      project: project?.name ?? null,
      projectPath: project?.path ?? null,
      uptime: i.uptime ?? null,
      command,
      url: `http://localhost:${s.port}`,
    });
  }

  // Forget cache entries for processes that are gone.
  const alive = new Set(pids);
  for (const cache of [winInfoCache, cwdCache, projectCache]) {
    for (const pid of cache.keys()) if (!alive.has(pid)) cache.delete(pid);
  }

  let rows = [...byKey.values()];
  if (!all) rows = rows.filter(isDevServer);
  return rows.sort((a, b) => a.port - b.port || (a.pid ?? 0) - (b.pid ?? 0));
}

/** A port counts as a dev server when we recognise the tool or the project behind it. */
export function isDevServer(row) {
  return Boolean(row.framework || row.project);
}
