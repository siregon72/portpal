import readline from 'node:readline';
import { scan } from './scan.js';
import { copy, killPid, openUrl } from './actions.js';
import { c, details, pad, stripAnsi, table, truncate, width } from './format.js';

const REFRESH_MS = 2500;
const MESSAGE_MS = 3000;

const ALT_SCREEN_ON = '\x1b[?1049h\x1b[?25l\x1b[H\x1b[2J';
const ALT_SCREEN_OFF = '\x1b[?25h\x1b[?1049l';

/** Full-screen, auto-refreshing list. Resolves when the user quits. */
export function interactive({ all = false } = {}) {
  const out = process.stdout;
  const input = process.stdin;

  const state = {
    rows: [],
    all,
    sel: 0,
    offset: 0,
    confirm: null, // row awaiting kill confirmation
    message: null, // { text, ok }
    loading: true,
    error: null,
  };

  let refreshTimer = null;
  let messageTimer = null;
  let scanning = false;
  let finish;
  const finished = new Promise((resolve) => (finish = resolve));

  const selected = () => state.rows[state.sel];
  const select = (i) => {
    state.sel = Math.max(0, Math.min(i, state.rows.length - 1));
  };

  async function refresh() {
    if (scanning) return;
    scanning = true;
    try {
      const keep = selected();
      state.rows = await scan({ all: state.all });
      state.error = null;
      // Keep the cursor on the same server when rows shift around.
      const i = keep ? state.rows.findIndex((r) => r.pid === keep.pid && r.port === keep.port) : -1;
      select(i >= 0 ? i : state.sel);
    } catch (e) {
      state.error = e.message;
    } finally {
      state.loading = false;
      scanning = false;
      render();
    }
  }

  function listLines(cols, room) {
    const count = state.rows.length;
    const t = table(state.rows, cols - 2);
    if (state.sel < state.offset) state.offset = state.sel;
    if (state.sel >= state.offset + room) state.offset = state.sel - room + 1;
    state.offset = Math.max(0, Math.min(state.offset, count - room));

    const lines = [c.gray(`  ${t.header}`)];
    for (let i = state.offset; i < Math.min(count, state.offset + room); i++) {
      lines.push(i === state.sel ? c.inverse(`> ${pad(t.plain[i], cols - 3)}`) : `  ${t.lines[i]}`);
    }
    if (count > room) lines.push(c.gray(`  ${state.sel + 1}/${count}`));
    return lines;
  }

  function statusLine() {
    if (state.confirm) {
      const r = state.confirm;
      return c.yellow(`Stop ${r.framework || r.process} (pid ${r.pid}) on :${r.port}? `) + c.bold('y') + c.gray('/n');
    }
    if (state.message) return state.message.ok ? c.green(state.message.text) : c.red(state.message.text);
    return '';
  }

  function footer(cols) {
    const keys = [
      ['↑↓', 'move'], ['enter', 'open'], ['x', 'stop'], ['c', 'copy url'],
      ['a', state.all ? 'dev only' : 'all ports'], ['r', 'refresh'], ['q', 'quit'],
    ];
    // Drop hints (keeping "quit") until the footer fits the terminal.
    while (keys.length > 1 && width(keys.map(([k, v]) => `${k} ${v}`).join('   ')) > cols - 1) keys.splice(-2, 1);
    return keys.map(([k, v]) => `${c.bold(k)} ${c.gray(v)}`).join('   ');
  }

  function render() {
    const cols = out.columns || 100;
    const height = out.rows || 30;
    const count = state.rows.length;
    const lines = [`${c.bold('portpal')}  ${c.gray(state.all ? `${count} listening ports` : `${count} dev server${count === 1 ? '' : 's'}`)}`, ''];

    if (state.error) {
      lines.push(c.red(state.error));
    } else if (state.loading) {
      lines.push(c.gray('scanning ports…'));
    } else if (!count) {
      lines.push(c.green('No dev servers running. Every port is free.'));
      if (!state.all) lines.push(c.gray('Press a to show every listening port.'));
    } else {
      const info = details(selected(), cols);
      const room = Math.max(3, height - lines.length - info.length - 6);
      lines.push(...listLines(cols, room), '', ...info);
    }
    lines.push('', statusLine(), footer(cols));

    // Last line of defence against wrapping, which would scroll the screen.
    const fit = (l) => (width(l) > cols ? truncate(stripAnsi(l), cols - 1) : l);
    out.write(`\x1b[H${lines.slice(0, height).map(fit).join('\x1b[K\n')}\x1b[K\x1b[J`);
  }

  function flash(text, ok = true) {
    state.message = { text, ok };
    render();
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      state.message = null;
      render();
    }, MESSAGE_MS);
  }

  async function stop(r) {
    flash(`stopping :${r.port}…`);
    const res = await killPid(r.pid);
    flash(res.ok ? `Stopped ${r.framework || r.process} on :${r.port}` : res.message, res.ok);
    await refresh();
  }

  async function onKey(str, key = {}) {
    if (key.ctrl && key.name === 'c') return quit();

    if (state.confirm) {
      const r = state.confirm;
      state.confirm = null;
      return key.name === 'y' ? stop(r) : flash('cancelled');
    }

    const r = selected();
    switch (key.name || str) {
      case 'q':
      case 'escape':
        return quit();
      case 'up':
      case 'k':
        select(state.sel - 1);
        return render();
      case 'down':
      case 'j':
        select(state.sel + 1);
        return render();
      case 'pageup':
        select(state.sel - 10);
        return render();
      case 'pagedown':
        select(state.sel + 10);
        return render();
      case 'home':
        select(0);
        return render();
      case 'end':
        select(state.rows.length - 1);
        return render();
      case 'return':
      case 'o':
        if (!r) return;
        openUrl(r.url);
        return flash(`Opened ${r.url}`);
      case 'x':
      case 'delete':
      case 'backspace':
        if (!r) return;
        state.confirm = r;
        return render();
      case 'c':
        if (!r) return;
        return (await copy(r.url)) ? flash(`Copied ${r.url}`) : flash('Could not reach the clipboard', false);
      case 'a':
        state.all = !state.all;
        state.sel = 0;
        state.offset = 0;
        state.loading = true;
        render();
        return refresh();
      case 'r':
        flash('refreshed');
        return refresh();
      default:
    }
  }

  function restoreTerminal() {
    if (input.isTTY) input.setRawMode(false);
    out.write(ALT_SCREEN_OFF);
  }

  function quit() {
    clearInterval(refreshTimer);
    clearTimeout(messageTimer);
    input.off('keypress', onKey);
    out.off('resize', render);
    process.off('SIGINT', quit);
    process.off('SIGTERM', quit);
    process.off('exit', restoreTerminal);
    input.pause();
    restoreTerminal();
    finish();
  }

  readline.emitKeypressEvents(input);
  if (input.isTTY) input.setRawMode(true);
  input.resume();
  input.on('keypress', onKey);
  out.on('resize', render);
  // Some terminals deliver Ctrl-C as a signal even in raw mode.
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('exit', restoreTerminal);
  out.write(ALT_SCREEN_ON);

  render();
  refresh();
  refreshTimer = setInterval(refresh, REFRESH_MS);
  return finished;
}
