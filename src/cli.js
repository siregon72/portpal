import { readFileSync } from 'node:fs';
import { scan } from './scan.js';
import { killPid, openUrl } from './actions.js';
import { c, details, table } from './format.js';

const HELP = `
${c.bold('portpal')} — see what's running on your ports, and stop it.

${c.bold('Usage')}
  portpal                    interactive list of your dev servers
  portpal ls                 print the list and exit
  portpal <port>             who is on this port?
  portpal kill <port...>     stop whatever is on these ports
  portpal open <port>        open http://localhost:<port> in your browser

${c.bold('Options')}
  -a, --all                  include every listening port, not just dev servers
      --json                 machine-readable output (ls, <port>)
  -f, --force                kill immediately (SIGKILL) instead of asking nicely
  -v, --version              print version
  -h, --help                 show this help

${c.bold('Examples')}
  portpal kill 3000          free port 3000 before starting your app
  portpal kill 3000 5173     free several ports at once
  "predev": "portpal kill 3000"   in package.json
`;

/** A mistake in how portpal was called: printed with a hint, exit code 1. */
export class UsageError extends Error {}

const FLAGS = {
  '-a': 'all', '--all': 'all',
  '--json': 'json',
  '-f': 'force', '--force': 'force',
  '-h': 'help', '--help': 'help',
  '-v': 'version', '--version': 'version',
  // `kill` never prompts; accepted so muscle memory from kill-port works.
  '-y': null, '--yes': null,
};

export function parseArgs(argv) {
  const flags = { all: false, json: false, force: false, help: false, version: false };
  const args = [];
  for (const a of argv) {
    if (a in FLAGS) {
      if (FLAGS[a]) flags[FLAGS[a]] = true;
    } else if (a.startsWith('-') && !/^-\d/.test(a)) {
      throw new UsageError(`unknown option ${a}`);
    } else {
      args.push(a);
    }
  }
  const [command = null, ...rest] = args;
  return { command, args: rest, flags };
}

/** "3000" or ":3000" → 3000. */
export function parsePort(s) {
  const n = Number(String(s).replace(/^:/, ''));
  if (!/^:?\d+$/.test(String(s)) || n < 1 || n > 65535) throw new UsageError(`"${s}" is not a port number`);
  return n;
}

const termWidth = () => process.stdout.columns || 100;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function list(flags) {
  const rows = await scan({ all: flags.all });
  if (flags.json) return console.log(JSON.stringify(rows, null, 2));
  if (!rows.length) {
    console.log(c.green('No dev servers running. Every port is free.'));
    if (!flags.all) console.log(c.gray('Use --all to include every listening port.'));
    return;
  }
  const t = table(rows, termWidth());
  console.log(c.gray(t.header));
  for (const line of t.lines) console.log(line);
  console.log(c.gray(`\n${plural(rows.length, flags.all ? 'listening port' : 'dev server')} · portpal kill <port> to stop one`));
}

async function who(port, flags) {
  const rows = (await scan({ all: true })).filter((r) => r.port === port);
  if (flags.json) return console.log(JSON.stringify(rows, null, 2));
  if (!rows.length) return console.log(`${c.green('✓')} port ${c.bold(port)} is free`);
  rows.forEach((r, i) => {
    if (i) console.log('');
    for (const line of details(r, termWidth())) console.log(line);
  });
}

async function kill(ports, flags) {
  if (!ports.length) throw new UsageError('which port? e.g. portpal kill 3000');
  const rows = await scan({ all: true });
  let failed = false;

  for (const port of ports) {
    const onPort = rows.filter((r) => r.port === port);
    if (!onPort.length) {
      console.log(`${c.gray('·')} :${port} is already free`);
      continue;
    }
    // One process can listen on IPv4 and IPv6 at once; stop it once.
    for (const r of new Map(onPort.map((x) => [x.pid, x])).values()) {
      const what = `${r.framework || r.process || 'process'} (pid ${r.pid ?? '?'})`;
      const res = await killPid(r.pid, { force: flags.force });
      if (res.ok) {
        console.log(`${c.green('✓')} stopped ${what} on :${port}`);
      } else {
        failed = true;
        console.log(`${c.red('✗')} could not stop ${what} on :${port}: ${res.message}`);
      }
    }
  }
  if (failed) process.exitCode = 1;
}

function open(port) {
  const url = `http://localhost:${port}`;
  openUrl(url);
  console.log(`Opening ${c.blue(url)}`);
}

function version() {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

export async function main(argv) {
  const { command, args, flags } = parseArgs(argv);
  if (flags.help || command === 'help') return console.log(HELP);
  if (flags.version) return console.log(version());

  switch (command) {
    case null:
      if (process.stdout.isTTY && process.stdin.isTTY && !flags.json) {
        const { interactive } = await import('./tui.js');
        await interactive({ all: flags.all });
        // A paused raw-mode stdin can keep Node alive on Windows; leave explicitly.
        process.exit(0);
      }
      return list(flags);
    case 'ls':
    case 'list':
      return list(flags);
    case 'kill':
    case 'stop':
    case 'free':
      return kill(args.map(parsePort), flags);
    case 'open':
      if (!args[0]) throw new UsageError('which port? e.g. portpal open 3000');
      return open(parsePort(args[0]));
    default:
      if (/^:?\d+$/.test(command)) return who(parsePort(command), flags);
      throw new UsageError(`unknown command "${command}"`);
  }
}

export function reportError(e) {
  if (e instanceof UsageError) {
    console.error(`${c.red('error')} ${e.message}\nRun ${c.bold('portpal --help')} for usage.`);
  } else {
    console.error(`${c.red('error')} ${e.message}`);
  }
  process.exitCode = 1;
}
