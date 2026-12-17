import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopListener } from '../src/listener.mjs';

test('service installation leaves all listeners alone if any identity is uncertain', () => {
  const script = '/app/bin/loupe.mjs', sent = [];
  const inspect = (pids, other) => (cmd, args) => {
    if (cmd === 'lsof') return pids;
    const field = args.at(-1), pid = args[2];
    if (field === 'ppid=') return '1';
    if (field === 'comm=') return pid === '12' && other ? 'another' : process.execPath;
    return process.execPath + (pid === '12' ? ' other.mjs serve' : ' ' + script + ' serve');
  };
  for (const other of [true, false]) assert.throws(() => stopListener(12345, script, inspect('11\n12', other), (pid) => sent.push(pid)), /occupied/);
  assert.deepEqual(sent, []);
  stopListener(12345, script, inspect('11', false), (pid) => sent.push(pid));
  assert.deepEqual(sent, [11]);
});
