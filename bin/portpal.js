#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { scan } from '../src/scan.js';
import { killPid, openUrl } from '../src/actions.js';
import { c, details, table } from '../src/format.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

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

function parseArgs(argv) {
  const flags = { all: false, json: false, force: false, help: false, version: false };
  const args = [];
  for (const a of argv) {
    if (a === '-a' || a === '--all') flags.all = true;
    else if (a === '--json') flags.json = true;
    else if (a === '-f' || a === '--force') flags.force = true;
    else if (a === '-h' || a === '--help') flags.help = true;
    else if (a === '-v' || a === '--version') flags.version = true;
    else if (a === '-y' || a === '--yes') { /* kill never prompts; accepted for compatibility */ }
    else if (a.startsWith('-')) fail(`unknown option ${a}`);
    else args.push(a);
  }
  return { flags, args };
}

function fail(msg) {
  console.error(`${c.red('error')} ${msg}\nRun ${c.bold('portpal --help')} for usage.`);
  process.exit(1);
}

function toPort(s) {
  const n = Number(String(s).replace(/^:/, ''));
  if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`"${s}" is not a port number`);
  return n;
}

const cols = () => process.stdout.columns || 100;

async function list(flags) {
  const rows = await scan({ all: flags.all });
  if (flags.json) return console.log(JSON.stringify(rows, null, 2));
  if (!rows.length) {
    console.log(c.green('No dev servers running. Every port is free.'));
    if (!flags.all) console.log(c.gray('Use --all to include every listening port.'));
    return;
  }
  const t = table(rows, cols());
  console.log(c.gray(t.header));
  for (const l of t.lines) console.log(l);
  console.log(c.gray(`\n${rows.length} ${flags.all ? 'listening' : 'dev server'}${rows.length === 1 ? '' : 's'} · portpal kill <port> to stop one`));
}

async function onPort(port) {
  const rows = await scan({ all: true });
  return rows.filter((r) => r.port === port);
}

async function who(port, flags) {
  const rows = await onPort(port);
  if (flags.json) return console.log(JSON.stringify(rows, null, 2));
  if (!rows.length) return console.log(`${c.green('✓')} port ${c.bold(port)} is free`);
  rows.forEach((r, i) => {
    if (i) console.log('');
    for (const l of details(r, cols())) console.log(l);
  });
}

async function kill(ports, flags) {
  if (!ports.length) fail('which port? e.g. portpal kill 3000');
  let failed = false;
  for (const port of ports) {
    const rows = await onPort(port);
    if (!rows.length) {
      console.log(`${c.gray('·')} :${port} is already free`);
      continue;
    }
    const pids = [...new Set(rows.map((r) => r.pid))];
    for (const pid of pids) {
      const r = rows.find((x) => x.pid === pid);
      const what = `${r.framework || r.process || 'process'} (pid ${pid})`;
      const res = await killPid(pid, { force: flags.force });
      if (res.ok) console.log(`${c.green('✓')} stopped ${what} on :${port}`);
      else {
        failed = true;
        console.log(`${c.red('✗')} could not stop ${what} on :${port}: ${res.message}`);
      }
    }
  }
  if (failed) process.exitCode = 1;
}

async function main() {
  const { flags, args } = parseArgs(process.argv.slice(2));
  if (flags.help) return console.log(HELP);
  if (flags.version) return console.log(version);

  const [cmd, ...rest] = args;
  if (!cmd) {
    if (process.stdout.isTTY && process.stdin.isTTY && !flags.json) {
      const { interactive } = await import('../src/tui.js');
      await interactive({ all: flags.all });
      // A paused raw-mode stdin can keep Node alive on Windows; leave explicitly.
      process.exit(0);
    }
    return list(flags);
  }
  if (cmd === 'ls' || cmd === 'list') return list(flags);
  if (cmd === 'kill' || cmd === 'stop' || cmd === 'free') return kill(rest.map(toPort), flags);
  if (cmd === 'open') {
    if (!rest[0]) fail('which port? e.g. portpal open 3000');
    const url = `http://localhost:${toPort(rest[0])}`;
    openUrl(url);
    return console.log(`Opening ${c.blue(url)}`);
  }
  if (cmd === 'help') return console.log(HELP);
  if (/^:?\d+$/.test(cmd)) return who(toPort(cmd), flags);
  fail(`unknown command "${cmd}"`);
}

main().catch((e) => {
  console.error(`${c.red('error')} ${e.message}`);
  process.exit(1);
});
