import readline from 'node:readline';
import { scan } from './scan.js';
import { copy, killPid, openUrl } from './actions.js';
import { c, details, pad, table, truncate, width } from './format.js';

const REFRESH_MS = 2500;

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

  let timer = null;
  let busy = false;
  let done;
  const finished = new Promise((r) => (done = r));

  const selected = () => state.rows[state.sel];

  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      const keep = selected();
      state.rows = await scan({ all: state.all });
      state.error = null;
      // Keep the cursor on the same server when rows shift around.
      if (keep) {
        const i = state.rows.findIndex((r) => r.pid === keep.pid && r.port === keep.port);
        if (i >= 0) state.sel = i;
      }
      state.sel = Math.min(state.sel, Math.max(0, state.rows.length - 1));
    } catch (e) {
      state.error = e.message;
    } finally {
      state.loading = false;
      busy = false;
      render();
    }
  }

  function render() {
    const cols = out.columns || 100;
    const rowsAvail = out.rows || 30;
    const lines = [];

    const count = state.rows.length;
    const title = `${c.bold('portpal')}  ${c.gray(state.all ? `${count} listening ports` : `${count} dev server${count === 1 ? '' : 's'}`)}`;
    lines.push(title, '');

    if (state.error) {
      lines.push(c.red(state.error));
    } else if (state.loading) {
      lines.push(c.gray('scanning ports…'));
    } else if (!count) {
      lines.push(c.green('No dev servers running. Every port is free.'));
      if (!state.all) lines.push(c.gray('Press a to show every listening port.'));
    } else {
      const t = table(state.rows, cols - 2);
      const detailLines = details(selected(), cols);
      const listRoom = Math.max(3, rowsAvail - lines.length - detailLines.length - 6);

      if (state.sel < state.offset) state.offset = state.sel;
      if (state.sel >= state.offset + listRoom) state.offset = state.sel - listRoom + 1;
      state.offset = Math.max(0, Math.min(state.offset, count - listRoom));

      lines.push(c.gray(`  ${t.header}`));
      for (let i = state.offset; i < Math.min(count, state.offset + listRoom); i++) {
        lines.push(i === state.sel ? c.inverse(`> ${pad(t.plain[i], cols - 3)}`) : `  ${t.lines[i]}`);
      }
      if (count > listRoom) lines.push(c.gray(`  ${state.sel + 1}/${count}`));
      lines.push('', ...detailLines);
    }

    lines.push('');
    if (state.confirm) {
      const r = state.confirm;
      lines.push(c.yellow(`Stop ${r.framework || r.process} (pid ${r.pid}) on :${r.port}? `) + c.bold('y') + c.gray('/n'));
    } else if (state.message) {
      lines.push(state.message.ok ? c.green(state.message.text) : c.red(state.message.text));
    } else {
      lines.push('');
    }

    const keys = [
      ['↑↓', 'move'], ['enter', 'open'], ['x', 'stop'], ['c', 'copy url'],
      ['a', state.all ? 'dev only' : 'all ports'], ['r', 'refresh'], ['q', 'quit'],
    ];
    // Drop hints from the end until the footer fits the terminal.
    while (keys.length > 1 && width(keys.map(([k, v]) => `${k} ${v}`).join('   ')) > cols - 1) keys.splice(-2, 1);
    lines.push(keys.map(([k, v]) => `${c.bold(k)} ${c.gray(v)}`).join('   '));

    const body = lines
      .slice(0, rowsAvail)
      .map((l) => (width(l) > cols ? truncate(l.replace(/\x1b\[[0-9;]*m/g, ''), cols - 1) : l))
      .join('\x1b[K\n');
    out.write(`\x1b[H${body}\x1b[K\x1b[J`);
  }

  function flash(text, ok = true) {
    state.message = { text, ok };
    render();
    clearTimeout(flash.t);
    flash.t = setTimeout(() => {
      state.message = null;
      render();
    }, 3000);
  }

  async function onKey(str, key = {}) {
    if (key.ctrl && key.name === 'c') return quit();

    if (state.confirm) {
      const r = state.confirm;
      state.confirm = null;
      if (key.name === 'y') {
        flash(`stopping :${r.port}…`);
        const res = await killPid(r.pid);
        flash(res.ok ? `Stopped ${r.framework || r.process} on :${r.port}` : res.message, res.ok);
        await refresh();
      } else {
        flash('cancelled');
      }
      return;
    }

    const r = selected();
    switch (key.name || str) {
      case 'q':
      case 'escape':
        return quit();
      case 'up':
      case 'k':
        state.sel = Math.max(0, state.sel - 1);
        return render();
      case 'down':
      case 'j':
        state.sel = Math.min(state.rows.length - 1, state.sel + 1);
        return render();
      case 'pageup':
        state.sel = Math.max(0, state.sel - 10);
        return render();
      case 'pagedown':
        state.sel = Math.min(state.rows.length - 1, state.sel + 10);
        return render();
      case 'home':
        state.sel = 0;
        return render();
      case 'end':
        state.sel = Math.max(0, state.rows.length - 1);
        return render();
      case 'return':
      case 'o':
        if (r) {
          openUrl(r.url);
          flash(`Opened ${r.url}`);
        }
        return;
      case 'x':
      case 'delete':
      case 'backspace':
        if (r) {
          state.confirm = r;
          render();
        }
        return;
      case 'c':
        if (r) flash((await copy(r.url)) ? `Copied ${r.url}` : 'Could not reach the clipboard', true);
        return;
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

  function quit() {
    clearInterval(timer);
    clearTimeout(flash.t);
    input.off('keypress', onKey);
    out.off('resize', render);
    if (input.isTTY) input.setRawMode(false);
    input.pause();
    out.write('\x1b[?25h\x1b[?1049l');
    done();
  }

  readline.emitKeypressEvents(input);
  if (input.isTTY) input.setRawMode(true);
  input.resume();
  input.on('keypress', onKey);
  out.on('resize', render);
  out.write('\x1b[?1049h\x1b[?25l\x1b[H\x1b[2J');
  process.once('exit', () => out.write('\x1b[?25h\x1b[?1049l'));

  render();
  refresh();
  timer = setInterval(refresh, REFRESH_MS);
  return finished;
}
