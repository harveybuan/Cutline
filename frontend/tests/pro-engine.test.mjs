import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const { plain, remember } = await import('../src/sections/pro/engine.ts');

test('answers are remembered up to a limit and failures are asked again', async () => {
  const known = remember(2);
  let asked = 0;
  const read = async () => (asked += 1);
  await known('a', read);
  await known('a', read);
  assert.equal(asked, 1);
  await known('b', read);
  // Used again, so `b` is the oldest now and has to go.
  await known('a', read);
  await known('c', read);
  await known('a', read);
  assert.equal(asked, 3);
  await known('b', read);
  assert.equal(asked, 4);
  await assert.rejects(known('d', () => Promise.reject(Error('no'))));
  assert.equal(await known('d', async () => 'yes'), 'yes');
});
test('a refusal is told without the names of commands', () => {
  assert.equal(
    plain('command `edit.paste` is not available right now: clipboard is empty'),
    'Clipboard is empty'
  );
  assert.equal(plain('edit failed: this edit would break sync: V3 is locked'), 'V3 is locked');
});
