import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// Provider sign-in lives on disk. No arbitrary variable from the service belongs in a turn.
export function toolEnv(...extra) {
  return Object.fromEntries(['HOME', 'PATH', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'SHELL', 'TERM', ...extra]
    .filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
}

const home = os.homedir();
const secrets = ['.ssh', '.aws', '.gnupg', '.netrc', '.git-credentials', '.config/gh', '.config/gcloud', '.docker', '.kube',
  '.npmrc', '.pypirc', '.codex', '.claude', '.claude.json', '.config/claude'].map((p) => path.join(home, p));
if (process.env.CODEX_HOME) secrets.push(path.resolve(process.env.CODEX_HOME));
export const denyRead = [...new Set(secrets.flatMap((p) => {
  try { return [p, fs.realpathSync.native(p)]; } catch { return [p]; }
}))];
export const secretPath = (file) => denyRead.some((p) => file === p || file.startsWith(p + path.sep));

export function codexPermissions(write) {
  const files = new Map([[':root', 'read'], [':workspace_roots', write ? 'write' : 'read']]);
  for (const p of write?.extra || []) files.set(p, 'write');
  for (const p of denyRead) files.set(p, 'deny');
  // Pass one TOML table. A dotted path in an override would otherwise be parsed as several keys.
  const table = [...files].map(([k, v]) => JSON.stringify(k) + '=' + JSON.stringify(v)).join(',');
  return ['default_permissions="loupe"', 'permissions.loupe.network.enabled=false', 'permissions.loupe.filesystem={' + table + '}'];
}

// The MCP server runs in the daemon, outside Claude's shell sandbox. Git needs neither helpers nor writes.
export function gitSandbox(bin, args) {
  if (process.platform !== 'darwin') return null;
  const profile = ['(version 1)', '(allow default)', '(deny network*)', '(deny process-fork)', '(deny file-write*)',
    '(allow file-write-data (literal "/dev/null"))', ...denyRead.map((p) => `(deny file-read* (subpath ${JSON.stringify(p)}))`)].join('\n');
  return {
    command: '/usr/bin/sandbox-exec', args: ['-p', profile, bin, '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    env: { ...toolEnv(), GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      GIT_PAGER: 'cat', PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  };
}
