import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';

const cwd = process.env.LOUPE_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'live-')));
const L = await import('../src/live.mjs');
const sessionId = 'live';

test('a timeout removes a queued question, and abandoned sessions reject outstanding answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = L.register({ sessionId, cwd });
  const pending = L.send(sessionId, 'expire');
  t.mock.timers.tick(1800000);
  await assert.rejects(pending, /30 minutes/);
  assert.equal(L.next(sessionId), null);
  const waiting = L.send(sessionId, 'forgotten');
  s.seen -= 61000;
  L.sweep();
  await assert.rejects(waiting, /left live mode/);
  assert.equal(L.known(sessionId), false);
});

test('live links need an actual checkout, including when a question is sent', async () => {
  L.register({ sessionId, cwd });
  assert.deepEqual(L.forRoot(''), []);
  assert.deepEqual(L.forRoot(null), []);
  assert.equal(L.forRoot(cwd).length, 1);
  const src = fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  const ask = vm.runInNewContext(src.slice(src.indexOf('async function liveAsk'), src.indexOf('// what loupe is in the middle')) + 'liveAsk', { L, uid: () => 'a' });
  const conv = { id: 'c', linked: { sessionId }, messages: [] };
  const ws = { root: cwd, review: { data: { convs: { c: conv } }, save() {} }, emit() {} };
  const done = ask(ws, conv, { text: 'read this', attachments: [{ path: 'file', text: 'code', label: '' }] });
  const q = L.next(sessionId);
  assert.match(q.text, /Selection of file/);
  assert.ok(L.answer(sessionId, q.id, { text: 'answer' }));
  await done;
  assert.equal(conv.messages[0].pending, false);
  assert.equal(conv.messages[0].text, 'answer');
  ws.root = null;
  await ask(ws, conv, { text: 'again' });
  assert.equal(conv.messages[1].pending, false);
  assert.match(conv.messages[1].error, /session/);
  assert.equal(L.next(sessionId), null);
  L.unregister(sessionId);
});
