import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const { jumper } = await import('../src/sections/pro/pro-history-model.ts');

const soon = () => new Promise((done) => setTimeout(done, 1));

test('a click while the history is still going somewhere does not go further', async () => {
  let at = 5;
  const jump = jumper(async () => {
    await soon();
    at -= 1;
    return null;
  });
  const first = jump('edit.undo', 3);
  await soon();
  await Promise.all([first, jump('edit.undo', 2)]);
  assert.equal(at, 2);
  await jump('edit.undo', 1);
  assert.equal(at, 1);
});
test('it ends at a step that is refused, and can go on after one that broke', async () => {
  let count = 0;
  const refused = jumper(async () => void (count += 1));
  await refused('edit.redo', 4);
  assert.equal(count, 1);
  const broken = jumper(async () => {
    count += 1;
    throw Error('gone');
  });
  await assert.rejects(broken('edit.redo', 2));
  await assert.rejects(broken('edit.redo', 2));
  assert.equal(count, 3);
});
