import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const M = await import('../src/sections/pro/pro-looks-model.ts');

const look = (id, slot, folder, favourite = false) => ({
  id,
  slot,
  folder,
  favourite,
  name: id + ' look',
  kind: 'file',
});
const looks = [
  look('Teal', 'look', 'Cutline / Cinema'),
  look('Warm', 'look', 'Adobe / Creative', true),
  look('Sony', 'camera', 'Adobe / Technical'),
];
const names = (wanted) => M.findLooks(looks, wanted).map((l) => l.id);

test('a slot shows its own looks, and words find the others too', () => {
  assert.deepEqual(names({ slot: 'look' }), ['Teal', 'Warm']);
  assert.deepEqual(names({ slot: 'camera' }), ['Sony']);
  assert.deepEqual(names({ slot: 'look', words: '  ADOBE ' }), ['Warm', 'Sony']);
  assert.deepEqual(names({ slot: 'look', words: 'adobe teal' }), []);
  assert.deepEqual(names({ slot: 'look', favourites: true }), ['Warm']);
  assert.deepEqual(names({ slot: 'look', folder: 'Cutline / Cinema' }), ['Teal']);
  assert.deepEqual(M.foldersFor(looks, 'look'), ['Cutline / Cinema', 'Adobe / Creative']);
});
test('pages hold 24, and a page that is gone becomes the last', () => {
  const list = Array.from({ length: 50 }, (_, i) => i);
  assert.deepEqual(M.pageOf(list, 2).shown, [48, 49]);
  assert.deepEqual(M.pageOf(list, 9).at, 2);
  assert.deepEqual(M.pageOf(list.slice(0, 5), 2), { pages: 1, at: 0, shown: [0, 1, 2, 3, 4] });
  assert.deepEqual(M.pageOf([], 0), { pages: 1, at: 0, shown: [] });
});
test('a look that could not be drawn does not move the pictures of the others', () => {
  const sheet = { url: '', columns: 2, cell: [96, 54], drawn: ['a', 'c', 'd'], failed: { b: '' } };
  assert.deepEqual(M.cellOf(sheet, 'a'), { x: 4, y: 4 });
  assert.deepEqual(M.cellOf(sheet, 'c'), { x: 104, y: 4 });
  assert.deepEqual(M.cellOf(sheet, 'd'), { x: 4, y: 62 });
  assert.equal(M.cellOf(sheet, 'b'), undefined);
});
test('the grades of a clip are told apart by what they are for', () => {
  const grade = (...masks) => ({ effect: 'lumetri', masks });
  const all = [{ effect: 'opacity', masks: [{}] }, grade(), grade({}), { effect: 'lumetri' }];
  assert.deepEqual(M.gradesOf(all), [
    { index: 1, object: false, label: 'Whole picture' },
    { index: 2, object: true, label: 'Object' },
    { index: 3, object: false, label: 'Whole picture 2' },
  ]);
  assert.deepEqual(M.gradesOf([]), []);
});
