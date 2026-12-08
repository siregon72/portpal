// Pure parsers for the output of netstat / lsof / ss / ps.
// Kept free of I/O so they can be unit-tested on any OS.

/** Split "127.0.0.1:3000", "[::1]:3000", "*:3000", "fe80::1%lo0:3000" into host and port. */
export function splitHostPort(s) {
  const i = s.lastIndexOf(':');
  if (i < 0) return null;
  const port = Number(s.slice(i + 1));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  let host = s.slice(0, i).replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (host === '*' || host === '') host = '0.0.0.0';
  return { host, port };
}

/** True when a bound address accepts connections from other machines. */
export function isExposed(host) {
  return host === '0.0.0.0' || host === '::' || host === '::0';
}

/**
 * Windows `netstat -ano`.
 * The state column is localized ("LISTENING", "수신 대기", ...), so a listening
 * socket is recognised by its foreign address being 0.0.0.0:0 or [::]:0 instead.
 */
export function parseNetstat(out) {
  const rows = [];
  for (const line of out.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || parts[0].toUpperCase() !== 'TCP') continue;
    if (!/^(0\.0\.0\.0|\[::\]):0$/.test(parts[2])) continue;
    const ep = splitHostPort(parts[1]);
    const pid = Number(parts[parts.length - 1]);
    if (!ep || !Number.isInteger(pid)) continue;
    rows.push({ port: ep.port, address: ep.host, pid });
  }
  return rows;
}

/** `lsof -nP -iTCP -sTCP:LISTEN -F pcn` (macOS / Linux fallback). */
export function parseLsof(out) {
  const rows = [];
  let pid = null;
  let name = null;
  for (const line of out.split(/\r?\n/)) {
    const tag = line[0];
    const val = line.slice(1);
    if (tag === 'p') {
      pid = Number(val);
      name = null;
    } else if (tag === 'c') {
      name = val;
    } else if (tag === 'n') {
      // Listening sockets look like "*:3000"; skip anything with a peer ("->").
      if (val.includes('->')) continue;
      const ep = splitHostPort(val);
      if (ep && pid) rows.push({ port: ep.port, address: ep.host, pid, name });
    }
  }
  return rows;
}

/** Linux `ss -ltnp`. */
export function parseSs(out) {
  const rows = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim() || /^State\s/i.test(line)) continue;
    const parts = line.trim().split(/\s+/);
    // Local address is the first column that ends in :<port>.
    const local = parts.find((p, i) => i > 0 && /:\d+$/.test(p));
    if (!local) continue;
    const ep = splitHostPort(local);
    if (!ep) continue;
    const users = [...line.matchAll(/\("([^"]*)",pid=(\d+)/g)];
    if (users.length === 0) {
      rows.push({ port: ep.port, address: ep.host, pid: null, name: null });
    }
    for (const [, name, pid] of users) {
      rows.push({ port: ep.port, address: ep.host, pid: Number(pid), name });
    }
  }
  return rows;
}

/** ps elapsed time "[[dd-]hh:]mm:ss" → seconds. */
export function parseEtime(s) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s.trim());
  if (!m) return null;
  const [, d = 0, h = 0, min, sec] = m;
  return Number(d) * 86400 + Number(h) * 3600 + Number(min) * 60 + Number(sec);
}

/** `ps -ww -o pid=,etime=,command=` → Map(pid → { uptime, command }). */
export function parsePs(out) {
  const map = new Map();
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    map.set(Number(m[1]), { uptime: parseEtime(m[2]), command: m[3].trim() });
  }
  return map;
}

/** `lsof -a -d cwd -p 1,2 -Fpn` → Map(pid → cwd). */
export function parseLsofCwd(out) {
  const map = new Map();
  let pid = null;
  for (const line of out.split(/\r?\n/)) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid) map.set(pid, line.slice(1));
  }
  return map;
}

/** Split a command line into arguments, honouring double and single quotes. */
export function tokenize(s) {
  const out = [];
  let cur = '';
  let quote = null;
  let started = false;
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) out.push(cur);
      cur = '';
      started = false;
    } else {
      cur += ch;
    }
  }
  if (started || cur) out.push(cur);
  return out;
}
