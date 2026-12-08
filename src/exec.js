import { execFile } from 'node:child_process';

/**
 * Run a command and always resolve (never reject).
 * Tools like `lsof` exit with code 1 when they find nothing, so callers
 * look at `stdout` first and only treat `missing` as a hard failure.
 */
export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: 32 * 1024 * 1024,
        encoding: 'utf8',
        ...opts,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          missing: err?.code === 'ENOENT',
          stdout: (stdout ?? '').replace(/^﻿/, ''),
          stderr: stderr ?? '',
        });
      },
    );
  });
}
