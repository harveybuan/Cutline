import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
import { readFileSync } from 'node:fs';
const K = await import('../src/sections/pro/pro-keymap.ts');
const M = await import('../src/sections/pro/pro-marker-text.ts');
const S = await import('../src/sections/pro/pro-script-model.ts');
const W = await import('../src/sections/pro/pro-workspaces.ts');
const T = await import('../src/sections/pro/pro-tree.ts');

const press = (key, code, more = {}) => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...more,
});
const entry = (id, ...bindings) => ({
  id,
  label: id,
  category: 'Edit',
  menu: ['Edit'],
  shortcuts: bindings.map(([keys, panel = null]) => ({ keys, panel })),
});
const commands = [
  { id: 'a', shortcut: 'Cmd+K' },
  { id: 'b', shortcut: null },
  { id: 'c', shortcut: 'Alt+J' },
];

test("the user's keys replace the default ones", () => {
  const map = K.byId([entry('a', ['Cmd+G']), entry('b', ['Delete', 'Timeline'])]);
  const k = press('k', 'KeyK', { metaKey: true });
  const g = press('g', 'KeyG', { metaKey: true });
  assert.equal(K.commandFor(k, commands, map, false), undefined);
  assert.equal(K.commandFor(g, commands, map, false).id, 'a');
  const del = press('Delete', 'Delete');
  assert.equal(K.commandFor(del, commands, map, false), undefined);
  assert.equal(K.commandFor(del, commands, map, true).id, 'b');
  assert.equal(K.commandFor(press('j', 'KeyJ', { altKey: true }), commands, map, false).id, 'c');
  assert.equal(K.keyOf(commands[0], map), 'Cmd+G');
  assert.equal(K.keyOf(commands[1], map), 'Delete');
  assert.equal(K.keyOf(commands[2], map), 'Alt+J');
});
test('recording writes shortcuts and finds who holds them', () => {
  assert.equal(K.recorded(press('Meta', 'MetaLeft', { metaKey: true })), '');
  assert.equal(K.recorded(press('K', 'KeyK', { metaKey: true, shiftKey: true })), 'Cmd+Shift+K');
  const list = [entry('a', ['Shift+Cmd+K']), entry('b', ['Cmd+Shift+K', 'Timeline'])];
  assert.deepEqual(
    K.holders(list, 'Cmd+Shift+K', null, 'x').map((e) => e.id),
    // The timeline's own key would come before a general one there.
    ['a', 'b']
  );
  assert.ok(K.sameKeys('Shift+Cmd+K', 'Cmd+Shift+K') && !K.sameKeys('Cmd+K', 'Cmd+Shift+K'));
  const used = K.taken(list, { meta: true, ctrl: false, alt: false, shift: true });
  assert.deepEqual(used.get('K'), ['a', 'b (Timeline)']);
  assert.deepEqual(used.get('Z'), ['Redo']);
});

test('chapters are written the way YouTube reads them', () => {
  const marks = [
    { start: 75.9, name: 'Second\nline' },
    { start: 0.2, name: 'Intro' },
    { start: 3700, name: '' },
  ];
  assert.deepEqual(M.chapters(marks, 4000), {
    text: '0:00:00 Intro\n0:01:15 Second line\n1:01:40 Chapter 3',
  });
  assert.equal(
    M.chapters([marks[1], { start: 20, name: 'b' }, { start: 40, name: 'c' }], 60).text,
    '0:00 Intro\n0:20 b\n0:40 c'
  );
});
test('chapters say what is missing', () => {
  const at = (...times) => times.map((start) => ({ start, name: 'x' }));
  assert.match(M.chapters([], 60).problem, /0:00.*3 more/);
  assert.match(M.chapters(at(5, 20, 40), 90).problem, /very start/);
  assert.match(M.chapters(at(0, 5, 40), 90).problem, /0:00 and 0:05/);
  assert.match(M.chapters(at(0, 20, 55), 60).problem, /before the end/);
});
test('markers are filtered by colour and words', () => {
  const list = [
    { name: 'Intro', comment: '', color: 'Green' },
    { name: 'Joke', comment: 'keep this', color: 'Rose' },
  ];
  assert.equal(M.filterMarkers(list, '', 'KEEP joke').length, 1);
  assert.equal(M.filterMarkers(list, 'Green', 'joke').length, 0);
});

test('a take covers lines by their order, and is found in the edit', () => {
  const lines = [1, 2, 7, 3].map((id) => ({ id, text: '' }));
  assert.deepEqual(S.covers(lines, { start_line: 2, end_line: 3 }), [2, 7, 3]);
  assert.deepEqual(S.span(lines, [3, 7]), { startLine: 7, endLine: 3 });
  assert.equal(S.span(lines, []), undefined);
  const segments = [{ item: 4, start: 100, sourceIn: 10, sourceOut: 50, speed: 2, reverse: false }];
  assert.equal(S.inEdit(segments, 4, 30), 110);
  assert.equal(S.inEdit(segments, 4, 60), undefined);
});

test('bins are walked and sequences are not files', () => {
  const tree = [
    { id: 1, name: 'Bin', children: [{ item: 2, type: 'Movie' }] },
    { item: 3, type: 'Sequence' },
    { item: 4, type: 'Script' },
  ];
  assert.deepEqual(
    T.filesOf(tree).map((e) => e.item),
    [2]
  );
});

test('layouts are kept, restored and survive damage', () => {
  const fresh = W.load(null);
  assert.equal(fresh.name, 'Editing');
  assert.deepEqual(W.load('nonsense'), fresh);
  const wide = { ...fresh, current: { ...fresh.current, leftWidth: 500 } };
  const mine = W.saveAs(wide, ' Mine ');
  assert.equal(mine.name, 'Mine');
  assert.equal(W.choose(W.choose(mine, 'Colour'), 'Mine').current.leftWidth, 500);
  assert.equal(W.saveAs(wide, 'Colour'), wide);
  assert.equal(W.remove(mine, 'Mine').name, 'Editing');
  assert.equal(W.load(JSON.stringify({ current: { leftWidth: 9999 } })).current.leftWidth, 640);
  assert.equal(W.load(JSON.stringify(mine)).saved.Mine.leftWidth, 500);
});

test('every setting offered exists in the engine', async () => {
  const { SECTIONS } = await import('../src/sections/pro/pro-settings-list.ts');
  const known = new Set(
    JSON.parse(readFileSync(new URL('./fixtures/prefs.json', import.meta.url), 'utf8'))
  );
  for (const s of SECTIONS) for (const [key] of s.lines) assert.ok(known.has(key), key);
});
test('labels are drawn in the shade and by the name the user chose', async () => {
  const L = await import('../src/sections/pro/pro-label-names.ts');
  const given = {
    violet: { name: 'Interview', color: '#ff0000' },
    iris: { name: ' ', color: '#1D4A64' },
  };
  assert.equal(L.shadeOf('Violet', given), '#ff0000');
  assert.equal(L.nameOf('Violet', given), 'Interview');
  // The engine's own shade is too dark for this app, so Cutline draws its own until one is chosen.
  assert.equal(L.shadeOf('Iris', given), L.shadeOf('Iris'));
  assert.equal(L.nameOf('Iris', given), 'Iris');
  assert.equal(L.shadeOf('#123456', given), '#123456');
  assert.notEqual(L.shadeOf('White'), L.shadeOf('Gray'));
});
test('a take is shown at the chosen moment, or at its first marked line', () => {
  const lines = [{ id: 1 }, { id: 2 }];
  const marks = [
    { id: 8, line: 2, source_time: 50 },
    { id: 9, line: 1, source_time: 20 },
  ];
  const take = { start_line: 1, end_line: 2, marks };
  assert.equal(S.pictureTime(lines, { ...take, thumbnail_time: 0 }), 0);
  assert.equal(S.pictureTime(lines, take), 50);
  // Its mark on line 2 is still stored when the take covers only line 1.
  assert.equal(S.pictureTime(lines, { ...take, end_line: 1 }), 20);
  assert.equal(S.pictureTime(lines, { ...take, marks: undefined }), 0);
});
