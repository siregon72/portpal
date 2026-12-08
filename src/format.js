// Terminal formatting: colors, display width (CJK-aware), tables.

const enabled = Boolean(process.stdout.isTTY) && !('NO_COLOR' in process.env) && process.env.TERM !== 'dumb';
const paint = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));

export const c = {
  bold: paint('1'),
  dim: paint('2'),
  inverse: paint('7'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  blue: paint('34'),
  magenta: paint('35'),
  cyan: paint('36'),
  gray: paint('90'),
};

export function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

function charWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (cp >= 0x300 && cp <= 0x36f) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}

/** Columns a string occupies in a terminal (Korean/Chinese/Japanese count as 2). */
export function width(s) {
  let w = 0;
  for (const ch of stripAnsi(s)) w += charWidth(ch.codePointAt(0));
  return w;
}

/** Cut plain text to `max` columns, ending with "…" when shortened. */
export function truncate(s, max) {
  s = String(s ?? '');
  if (width(s) <= max) return s;
  if (max <= 0) return '';
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = charWidth(ch.codePointAt(0));
    if (w + cw > max - 1) break;
    out += ch;
    w += cw;
  }
  return out + '…';
}

export function pad(s, n) {
  return s + ' '.repeat(Math.max(0, n - width(s)));
}

export function formatUptime(sec) {
  if (sec == null) return '-';
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const GAP = '  ';

/**
 * Lay out rows as a table that fits `cols` terminal columns.
 * Returns { header, lines } with plain-text cells already padded; `lines[i]`
 * matches `rows[i]` so callers can highlight a selected line.
 */
export function table(rows, cols = 100) {
  const cells = rows.map((r) => ({
    port: String(r.port),
    app: r.framework || r.process || '?',
    project: r.project || '-',
    pid: r.pid == null ? '-' : String(r.pid),
    up: formatUptime(r.uptime),
    bind: r.exposed ? 'LAN' : 'local',
  }));
  const head = { port: 'PORT', app: 'APP', project: 'PROJECT', pid: 'PID', up: 'UPTIME', bind: 'BIND' };
  const widest = (k, cap) => Math.min(cap, Math.max(width(head[k]), ...cells.map((x) => width(x[k]))));

  const w = {
    port: widest('port', 5),
    app: widest('app', 16),
    pid: widest('pid', 7),
    up: widest('up', 7),
    bind: widest('bind', 5),
  };
  const fixed = w.port + w.app + w.pid + w.up + w.bind + GAP.length * 5;
  w.project = Math.max(8, Math.min(widest('project', 40), cols - fixed - 1));
  const showBind = fixed + w.project < cols;

  const keys = ['port', 'app', 'project', 'pid', 'up', ...(showBind ? ['bind'] : [])];
  const line = (x, style = {}) =>
    keys
      .map((k) => {
        const text = pad(truncate(x[k], w[k]), w[k]);
        return style[k] ? style[k](text) : text;
      })
      .join(GAP);

  return {
    header: line(head),
    lines: cells.map((x, i) =>
      line(x, {
        port: c.bold,
        app: rows[i].framework ? c.cyan : c.gray,
        project: rows[i].project ? (s) => s : c.gray,
        pid: c.gray,
        up: c.gray,
        bind: rows[i].exposed ? c.yellow : c.gray,
      }),
    ),
    plain: cells.map((x) => line(x)),
  };
}

/** Multi-line description of one row, for `portpal <port>` and the TUI detail pane. */
export function details(r, cols = 100) {
  const label = (s) => c.gray(pad(s, 9));
  const room = Math.max(20, cols - 11);
  const out = [
    `${c.bold(`:${r.port}`)}  ${c.cyan(r.framework || r.process || 'unknown')}  ` +
      (r.exposed ? c.yellow(`listening on ${r.address} (reachable from your network)`) : c.gray(`listening on ${r.address}`)),
  ];
  if (r.project) out.push(`  ${label('project')}${r.project}${r.projectPath ? c.gray(`  ${truncate(r.projectPath, room - width(r.project) - 2)}`) : ''}`);
  out.push(`  ${label('process')}${r.process || '?'}  ${c.gray(`pid ${r.pid ?? '?'}`)}  ${c.gray(`up ${formatUptime(r.uptime)}`)}`);
  if (r.command) out.push(`  ${label('command')}${c.gray(truncate(r.command.replace(/\s+/g, ' '), room))}`);
  out.push(`  ${label('url')}${c.blue(r.url)}`);
  return out;
}
