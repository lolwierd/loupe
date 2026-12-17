import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const tmp = process.env.LOUPE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'loupe-storage-'));
const { JsonFile } = await import('../src/util.mjs');

test('only missing state starts empty, and a clean flush never replaces a file', () => {
  const file = path.join(tmp, 'data');
  const state = new JsonFile(file, {});
  fs.writeFileSync(file, '{');
  state.flush();
  assert.throws(() => new JsonFile(file, {}), /cannot read/);
  assert.throws(() => new JsonFile(tmp, {}), /cannot read/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});

test('a failed debounced write keeps the dirty value for retry', async () => {
  const file = path.join(tmp, 'retry');
  const state = new JsonFile(file, {});
  fs.mkdirSync(file);
  state.data.mark = 1;
  state.save();
  await delay(350);
  assert.equal(state.dirty, true);
  fs.rmdirSync(file);
  state.retire();
  assert.equal(state.dirty, false);
  state.data.mark = 2;
  state.save(true);
  assert.equal(JSON.parse(fs.readFileSync(file)).mark, 1);
});
