import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
process.env.LOUPE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-'));
const { Workspace, viewKey } = await import('../src/workspaces.mjs');

test('filename keys and legacy unticks survive JSON and reach the browser in one batch', () => {
  const ws = new Workspace({ id: 'marks', kind: 'local' });
  const files = ['constructor', '__proto__', 'toString'].map((path, i) => ({ path, oldBlob: 'a', blob: i ? 'b' : null }));
  const lines = [];
  let dropped = 0;
  ws.clients.add({ write: (line) => lines.push(line) });
  ws.clients.add({ write: () => false, destroy: () => dropped++ });
  for (const f of files) {
    assert.equal(ws.isViewed(f), false);
    ws.review.data.viewed[f.path] = [f.blob || 'gone:a'];
    assert.equal(ws.isViewed(f), true);
  }
  ws.markFiles(files.map((f) => ({ path: f.path, blob: viewKey(f), viewed: false })));
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0].split('\ndata: ')[1]).marks.length, 3);
  const src = fs.readFileSync(new URL('../web/js/cards.js', import.meta.url), 'utf8');
  const browser = vm.runInNewContext(src.slice(src.indexOf('export const viewKey'), src.indexOf('export const lines')).replaceAll('export ', '') + 'isViewed',
    { S: { review: JSON.parse(JSON.stringify(ws.review.data)) } });
  for (const f of files) {
    assert.equal(ws.isViewed(f), false);
    assert.equal(browser(f), false);
    ws.setViewed(f.path, viewKey(f), true);
  }
  assert.equal(dropped, 1);
  ws.review.retire();
  assert.equal(new Workspace(ws.rec).leftFor(files).files, 0);
});
