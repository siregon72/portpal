import { spawn } from 'node:child_process';
import { run } from './exec.js';

const platform = process.platform;
const PROTECTED = new Set([0, 1, 4, process.pid]);

/** Open a URL in the default browser. */
export function openUrl(url) {
  const [cmd, args] =
    platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : platform === 'darwin' ? ['open', [url]]
        : ['xdg-open', [url]];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Stop a process. On Windows the whole process tree goes (so `npm run dev`
 * wrappers do not keep the port). Elsewhere: SIGTERM, then SIGKILL after 3s.
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function killPid(pid, { force = false } = {}) {
  if (pid == null) return { ok: false, message: 'owner process is hidden (try sudo)' };
  if (PROTECTED.has(pid)) return { ok: false, message: `refusing to stop system process ${pid}` };

  if (platform === 'win32') {
    const r = await run('taskkill', ['/PID', String(pid), '/T', '/F']);
    if (r.ok || !alive(pid)) return { ok: true, message: `stopped pid ${pid}` };
    const denied = /access is denied|액세스가 거부/i.test(r.stderr + r.stdout);
    return { ok: false, message: denied ? `access denied for pid ${pid} (try an Administrator terminal)` : (r.stderr || r.stdout).trim() };
  }

  try {
    process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch (e) {
    if (e.code === 'ESRCH') return { ok: true, message: `pid ${pid} already exited` };
    if (e.code === 'EPERM') return { ok: false, message: `permission denied for pid ${pid} (try sudo)` };
    return { ok: false, message: e.message };
  }
  for (let i = 0; i < 30; i++) {
    if (!alive(pid)) return { ok: true, message: `stopped pid ${pid}` };
    await wait(100);
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // exited between checks
  }
  await wait(200);
  return alive(pid)
    ? { ok: false, message: `pid ${pid} is still running` }
    : { ok: true, message: `force-stopped pid ${pid}` };
}

const CLIPBOARD =
  platform === 'win32' ? [['clip', []]]
    : platform === 'darwin' ? [['pbcopy', []]]
      : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];

function pipeTo(cmd, args, text) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
}

/** Copy text to the clipboard, trying each available tool. Resolves to true on success. */
export async function copy(text) {
  for (const [cmd, args] of CLIPBOARD) {
    if (await pipeTo(cmd, args, text)) return true;
  }
  return false;
}
