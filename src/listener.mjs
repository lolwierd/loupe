import { execFileSync } from 'node:child_process';

// A port identifies a socket, not the program holding it. Only take over a daemon launched by this installation.
export function stopListener(port, script, run = execFileSync, kill = process.kill) {
  const occupied = () => new Error(`port ${port} is occupied or its listener could not be verified; stop it before installing`);
  let pids;
  try {
    pids = String(run('lsof', ['-nP', '-t', '-iTCP:' + port, '-sTCP:LISTEN'])).trim().split(/\s+/).filter(Boolean);
  } catch (e) {
    if (e.status === 1 && !String(e.stderr || '').trim()) return;
    throw occupied();
  }
  const ps = (pid, field) => String(run('ps', ['-ww', '-p', pid, '-o', field + '='])).trim();
  const ours = (pid, args) => /^\d+$/.test(pid) && Number(pid) > 1 && ps(pid, 'comm') === process.execPath &&
    ps(pid, 'command') === `${process.execPath} ${script} serve${args}`;
  const targets = new Set();
  try {
    for (const pid of pids) {
      if (!ours(pid, '')) throw occupied();
      // The background supervisor would otherwise bring its child straight back.
      const parent = ps(pid, 'ppid');
      targets.add(Number(ours(parent, ' --watch') ? parent : pid));
    }
  } catch { throw occupied(); }
  for (const pid of targets) kill(pid, 'SIGTERM');
}
