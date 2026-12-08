<div align="center">

# portpal

**See which dev servers are running on which ports — and stop them.**

[![npm](https://img.shields.io/npm/v/@siregon72/portpal)](https://www.npmjs.com/package/@siregon72/portpal)
[![CI](https://github.com/siregon72/portpal/actions/workflows/ci.yml/badge.svg)](https://github.com/siregon72/portpal/actions/workflows/ci.yml)
![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue)
[![license](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

<img src="https://raw.githubusercontent.com/siregon72/portpal/main/docs/demo.svg" alt="portpal showing a list of running dev servers" width="760">

[한국어](README.ko.md)

</div>

```
Error: listen EADDRINUSE: address already in use :::3000
```

You have five terminals open. Something is on port 3000. Is it the Next.js app from this morning? A zombie Vite server? Docker?

`portpal` answers in one command — with the **project name**, the **framework**, and **how long it has been running** — and lets you open or stop it with a single key.

## Quick start

```bash
npx @siregon72/portpal
```

or install it globally:

```bash
npm install -g @siregon72/portpal
portpal
```

Requires Node.js 18+. No other dependencies.

## What you get

- **Every dev server at a glance**: port, framework, project, PID, uptime.
- **Knows what it's looking at**: Next.js, Vite, Nuxt, Astro, SvelteKit, Remix, Angular, Storybook, NestJS, Django, Flask, FastAPI/Uvicorn, Rails, Laravel, Spring Boot, Docker, Postgres, Redis, Ollama and more.
- **Knows which project it belongs to**: reads the `package.json` / `pyproject.toml` / `go.mod` … behind each process.
- **Hides the noise**: system services are filtered out by default (`a` or `--all` shows everything).
- **Warns about exposure**: `LAN` means the server is reachable from other machines on your network.
- **Open, copy, stop**: open the URL in your browser, copy it, or kill the server (and its child processes) without hunting for PIDs.
- **Cross-platform**, **zero dependencies**, and it works in scripts too (`--json`, exit codes).

## Usage

```
portpal                    interactive list of your dev servers
portpal ls                 print the list and exit
portpal <port>             who is on this port?
portpal kill <port...>     stop whatever is on these ports
portpal open <port>        open http://localhost:<port> in your browser
```

| Option | |
|---|---|
| `-a, --all` | include every listening port, not just dev servers |
| `--json` | machine-readable output (`ls`, `<port>`) |
| `-f, --force` | kill immediately (SIGKILL) instead of asking nicely |

### Interactive keys

| Key | Action |
|---|---|
| `↑` `↓` / `j` `k` | move |
| `Enter` / `o` | open in browser |
| `x` | stop the server (asks for confirmation) |
| `c` | copy URL |
| `a` | toggle dev servers / all ports |
| `r` | refresh (also refreshes automatically) |
| `q` / `Esc` | quit |

### Free a port before starting your app

```json
{
  "scripts": {
    "predev": "portpal kill 3000",
    "dev": "next dev"
  }
}
```

Add it to a project with `npm i -D @siregon72/portpal`. `portpal kill` exits with `0` when the port is already free, so it is safe to put in front of any command.

### Who is on that port?

```console
$ portpal 3000
:3000  Next.js  listening on 127.0.0.1
  project  storefront  ~/code/storefront
  process  node  pid 48211  up 2h 14m
  command  node ~/code/storefront/node_modules/.bin/next dev
  url      http://localhost:3000
```

## How it works

| OS | Ports | Process details |
|---|---|---|
| Windows | `netstat -ano` | `Get-CimInstance Win32_Process` (command line, start time) |
| macOS | `lsof -iTCP -sTCP:LISTEN` | `ps`, `lsof -d cwd` |
| Linux | `ss -ltnp` (falls back to `lsof`) | `ps`, `/proc/<pid>/cwd` |

The framework is recognised from the process command line, and the project by walking up from the script path or working directory to the nearest project file. Nothing is sent anywhere — it only reads local process information.

On macOS and Linux you only see details of your own processes unless you run it with `sudo`; that is usually exactly the dev servers you care about.

## Contributing

Issues and pull requests are welcome — especially new framework signatures in [`src/detect.js`](src/detect.js). Run the tests with:

```bash
npm test
```

## License

[MIT](LICENSE)
