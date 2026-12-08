import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { tokenize } from './parse.js';

// Order matters: specific frameworks first, bare runtimes last.
const FRAMEWORKS = [
  ['Next.js', /\/next\/dist\/|\bnext (dev|start)\b|next-server|next-router-worker/],
  ['Nuxt', /\bnuxi\b|\/nuxt\//],
  ['Astro', /\/astro\/|\bastro (dev|preview)\b/],
  ['Remix', /\/@remix-run\/|\bremix (dev|vite:dev)\b/],
  ['SvelteKit', /\/@sveltejs\/kit\/|svelte-kit/],
  ['Storybook', /storybook/],
  ['Gatsby', /\/gatsby\/|\bgatsby (develop|serve)\b/],
  ['Angular', /\/@angular\/cli\/|\bng serve\b/],
  ['Vue CLI', /vue-cli-service/],
  ['React Scripts', /react-scripts/],
  ['Expo', /\/expo\/|\bexpo start\b/],
  ['Webpack', /webpack-dev-server|\/webpack\/bin\/|\bwebpack serve\b/],
  ['Parcel', /\/parcel\/|\bparcel (serve|watch)\b/],
  ['Vite', /\/vite\/|\bvite\b/],
  ['NestJS', /\/@nestjs\/|\bnest start\b/],
  ['Wrangler', /wrangler/],
  ['Firebase', /firebase-tools|firebase emulators/],
  ['Nodemon', /nodemon/],
  ['Django', /manage\.py\s+runserver/],
  ['Flask', /\bflask\b/],
  ['Uvicorn', /uvicorn/],
  ['Gunicorn', /gunicorn/],
  ['Streamlit', /streamlit/],
  ['Jupyter', /jupyter/],
  ['Rails', /\brails (s|server)\b|\bpuma\b/],
  ['Jekyll', /jekyll/],
  ['Hugo', /(^|\/)hugo(\.exe)?\b/],
  ['Laravel', /artisan\s+serve/],
  ['PHP', /\bphp(\.exe)?\b.*\s-s\s/],
  ['Spring Boot', /spring-boot|org\.springframework/],
  ['Docker', /com\.docker|docker-proxy|vpnkit|wslrelay|dockerd/],
  ['PostgreSQL', /postgres/],
  ['MySQL', /mysqld|mariadbd/],
  ['Redis', /redis-server/],
  ['MongoDB', /mongod\b/],
  ['Ollama', /ollama/],
  ['Bun', /(^|\/)bun(\.exe)?\b/],
  ['Deno', /(^|\/)deno(\.exe)?\b/],
  ['Node.js', /(^|\/)node(\.exe)?\b/],
  ['Python', /(^|\/)python[\d.]*w?(\.exe)?\b/],
  ['Ruby', /(^|\/)ruby(\.exe)?\b/],
  ['Java', /(^|\/)java(\.exe)?\b/],
  ['.NET', /(^|\/)dotnet(\.exe)?\b/],
  ['Go', /\/go-build\d*\//],
];

/** Guess what is serving a port from its command line (or process name). */
export function detectFramework(command, name) {
  const s = `${command || ''} ${name || ''}`.replace(/\\/g, '/').toLowerCase().trim();
  if (!s) return null;
  for (const [label, re] of FRAMEWORKS) if (re.test(s)) return label;
  return null;
}

const MARKERS = [
  'package.json', 'deno.json', 'pyproject.toml', 'manage.py', 'requirements.txt',
  'Cargo.toml', 'go.mod', 'Gemfile', 'composer.json', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'mix.exs', '.git',
];

// Folders that hold installed tools, never a user's project.
const SYSTEM_DIR = new RegExp(
  [
    String.raw`^[a-z]:[\\/](program files|program files \(x86\)|windows|programdata)([\\/]|$)`,
    String.raw`^/(usr|bin|sbin|library|system|nix|snap)(/|$)`,
    String.raw`[\\/](appdata[\\/](roaming[\\/](npm|nvm)|local[\\/](programs|microsoft))|\.nvm|\.volta|\.fnm|\.pyenv|\.rbenv|\.cargo|\.rustup|\.asdf|\.bun|\.deno|scoop|homebrew)([\\/]|$)`,
  ].join('|'),
  'i',
);

// Path segments that sit *inside* a project (dependencies, virtualenvs).
const VENDOR_SEGMENT = /[\\/](node_modules|\.venv|venv|site-packages|vendor)[\\/]/i;

const isAbsolute = (p) => /^[a-z]:[\\/]/i.test(p) || p.startsWith('/');

function hasMarker(dir) {
  return MARKERS.some((m) => existsSync(join(dir, m)));
}

const normalize = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Walk up from `start` to the nearest folder that looks like a project root. */
export function findProjectRoot(start) {
  const home = normalize(homedir());
  let dir = start;
  for (let i = 0; i < 12 && dir; i++) {
    if (normalize(dir) === home || SYSTEM_DIR.test(dir)) return null;
    if (!VENDOR_SEGMENT.test(dir + '/') && hasMarker(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function projectInfo(root) {
  let name = basename(root);
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (typeof pkg.name === 'string' && pkg.name) name = pkg.name;
  } catch {
    // no package.json, or not valid JSON: keep the folder name
  }
  return { name, path: root };
}

function startDir(p) {
  try {
    return statSync(p).isDirectory() ? p : dirname(p);
  } catch {
    return dirname(p);
  }
}

/**
 * Find the project a server belongs to.
 * 1. a path that runs through node_modules / .venv / site-packages (very reliable)
 * 2. the process working directory (macOS / Linux)
 * 3. any other absolute path in the arguments (e.g. `node C:\app\server.js`)
 * 4. a relative script path resolved against the working directory
 * @returns {{ name: string, path: string } | null}
 */
export function detectProject({ command, cwd }) {
  const root = findRootInCommand(command || '', cwd);
  return root ? projectInfo(root) : null;
}

function findRootInCommand(command, cwd) {
  // "--config=C:\app\vite.config.js" → also consider the part after "=".
  const tokens = tokenize(command).flatMap((t) => {
    const eq = t.indexOf('=');
    return eq > 0 ? [t, t.slice(eq + 1)] : [t];
  });
  const [exe, ...args] = tokens;
  const abs = tokens.filter(isAbsolute);

  for (const t of abs) {
    const m = VENDOR_SEGMENT.exec(t);
    const root = m && t.slice(0, m.index);
    if (root && !SYSTEM_DIR.test(root) && hasMarker(root)) return root;
  }

  if (cwd) {
    const root = findProjectRoot(cwd);
    if (root) return root;
  }

  for (const t of abs) {
    if (t === exe || VENDOR_SEGMENT.test(t) || SYSTEM_DIR.test(t)) continue;
    const root = findProjectRoot(startDir(t));
    if (root) return root;
  }

  if (cwd) {
    for (const t of args) {
      if (isAbsolute(t) || t.startsWith('-') || !/[\\/.]/.test(t)) continue;
      const root = findProjectRoot(startDir(join(cwd, t)));
      if (root) return root;
    }
  }
  return null;
}
