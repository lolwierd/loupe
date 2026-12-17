import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-life-')));
process.env.LOUPE_HOME = path.join(tmp, 'state');
const W = await import('../src/workspaces.mjs');
after(() => { W.registry.flush(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('launcher summaries and heartbeats never open a cold review', () => {
  const list = W.registry.data.workspaces;
  for (let n = 0; n < 260; n++) list.push({ id: 'r' + n, slug: 'local/r' + n, kind: 'local', root: path.join(tmp, 'r' + n) });
  const bad = path.join(process.env.LOUPE_HOME, 'ws', 'r0');
  fs.mkdirSync(bad);
  fs.writeFileSync(path.join(bad, 'review.json'), '{');
  assert.equal(W.summaries().length, 260);
  assert.equal([...W.active()].length, 0);
  assert.equal([...W.streaming()].length, 0);
  assert.equal(W.record('r255'), list[255]);
  assert.throws(() => W.get('r0'), /cannot read/);

  const ws = W.bySlug('local/r1');
  ws.meta = { branch: 'topic', dirty: 2 };
  let scans = 0;
  ws.lastSession = () => { scans++; return null; };
  W.summaries(); W.summaries();
  assert.equal(scans, 1);
  ws.review.data.notes = { pending: true };
  W.evictIdle(Date.now() + 3600000);
  assert.equal([...W.active()].length, 1);
  ws.review.data.notes.pending = false;
  W.evictIdle(Date.now() + 3600000);
  assert.equal([...W.active()].length, 0);
  assert.equal(W.summaries()[1].branch, 'topic');
  assert.equal(W.summaries()[1].dirty, 2);
  assert.equal(ws.review.retired, true);
});

test('closing flushes, ends every stream and prevents late writes after reopening', async () => {
  const root = path.join(tmp, 'checkout');
  execFileSync('git', ['init', '-q', root]);
  const old = await W.openTarget(root);
  old.setViewed('first', 'a..b', true);
  const events = [];
  old.startWatching = () => {};
  for (let i = 0; i < 2; i++) old.addClient({ end: (line) => events.push(line) });
  assert.equal([...W.streaming()].length, 1);
  await W.close(old.id);
  assert.equal(old.review.retired, true);
  assert.equal(old.lifetime.signal.aborted, true);
  assert.equal(events.length, 2);
  assert.ok(events.every((line) => line.startsWith('event: closed')));
  assert.equal(old.clients.size, 0);
  assert.equal([...W.streaming()].length, 0);
  const reopened = await W.openTarget(root);
  assert.equal(reopened.id, old.id);
  assert.deepEqual(reopened.review.data.viewed.first, ['a..b']);
  reopened.setViewed('second', 'b..c', true);
  reopened.review.flush();
  old.setViewed('late', 'a..c', true);
  old.review.save(true);
  const saved = JSON.parse(fs.readFileSync(reopened.review.file, 'utf8'));
  assert.deepEqual(Object.keys(saved.viewed), ['first', 'second']);
  await W.close(reopened.id);
});

test('the terminal event stops reconnects and returns the closed tab to the launcher', () => {
  const source = fs.readFileSync(new URL('../web/js/main.js', import.meta.url), 'utf8');
  const live = source.slice(source.indexOf('let wsEs = null;'), source.indexOf('let changedT = null;'));
  let stop, closed = false, target;
  vm.runInNewContext(live + '\nlistenWs()', {
    S: { id: 'test' }, location: { replace: (path) => { target = path; } },
    EventSource: class {
      addEventListener(name, fn) { if (name === 'closed') stop = fn; }
      close() { closed = true; }
    },
  });
  stop({ data: '{}' });
  assert.equal(closed, true);
  assert.equal(target, '/home');
});
