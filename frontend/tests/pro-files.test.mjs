import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const B = await import('../src/sections/pro/pro-bin-model.ts');
const V = await import('../src/sections/pro/pro-versions-model.ts');

test('bins come first, numbers count and empty values come last both ways', () => {
  const list = [
    { name: 'take 10', w: '4' },
    { name: 'take 2', w: '' },
    { name: 'Bin', children: [] },
    { name: 'take 1', w: '12' },
  ];
  const names = (column, descending) =>
    B.sorted(list, { column, descending }, (e) => e.w).map((e) => e.name);
  assert.deepEqual(names('Name', false), ['Bin', 'take 1', 'take 2', 'take 10']);
  assert.deepEqual(names('Name', true), ['Bin', 'take 10', 'take 2', 'take 1']);
  assert.deepEqual(names('Width', false), ['Bin', 'take 10', 'take 1', 'take 2']);
  assert.deepEqual(names('Width', true), ['Bin', 'take 1', 'take 10', 'take 2']);
  assert.deepEqual(names('', false), ['Bin', 'take 10', 'take 2', 'take 1']);
  assert.deepEqual(B.nextOrder({ column: 'Name', descending: false }, 'Name').descending, true);
  assert.deepEqual(B.nextOrder({ column: 'Name', descending: true }, 'Size').descending, false);
});
test('passing over a file stays inside it', () => {
  assert.equal(B.hoverTime(0.5, 10), 5);
  assert.equal(B.hoverTime(-1, 10), 0);
  assert.ok(B.hoverTime(2, 10) < 10);
  assert.equal(B.hoverTime(0.5, 0), 0);
});
test('Shift-click takes the rows between, also when the first one is gone', () => {
  assert.deepEqual(B.between([4, 5, 6, 7], 7, 5), [5, 6, 7]);
  assert.deepEqual(B.between([4, 5], 9, 5), [5]);
  assert.deepEqual(B.between([4, 5], undefined, 5), [5]);
  assert.deepEqual(B.between([4, 5], 4, 9), []);
});
test('a drawn frame takes the cards it touches', () => {
  const cards = [
    { x: 0, y: 0, size: 100, id: 1 },
    { x: 200, y: 0, size: 100, id: 2 },
  ];
  const ids = (a, b) => B.framed(cards, a, b).map((c) => c.id);
  assert.deepEqual(ids({ x: 150, y: 50 }, { x: 90, y: 10 }), [1]);
  assert.deepEqual(ids({ x: 0, y: 0 }, { x: 300, y: 80 }), [1, 2]);
  assert.deepEqual(ids({ x: 0, y: 95 }, { x: 300, y: 120 }), []);
});
test('versions are read from their names, newest first, and nothing else is', () => {
  const list = V.versionsOf([
    '/a/abc-2026-12-26_04-27-59-1798259279.fcproj',
    '/a/abc-2026-12-26_04-27-59-1798259279-collision-1.fcproj',
    '/a/abc-2026-12-26_05-00-00-1798261200.fcproj',
    '/a/abc.fcproj',
    '/a/abc-12.fcproj',
  ]);
  assert.deepEqual(
    list.map((v) => v.time),
    [1798261200, 1798259279, 1798259279]
  );
  const date = new Date(2026, 11, 26, 4, 7, 9);
  const name = V.versionName('abc', date);
  assert.match(name, /^abc-2026-12-26_04-07-09-\d{10}\.fcproj$/);
  assert.equal(V.versionOf('/x/' + name).time, date.getTime() / 1000);
  assert.equal(V.nameOfFile('/x/y/abc.fcproj'), 'abc');
});
test('a version is due by the settings, and when the clock went back', () => {
  assert.equal(V.versionDue(undefined, 5, 1000), true);
  assert.equal(V.versionDue(1000, 5, 1299), false);
  assert.equal(V.versionDue(1000, 5, 1300), true);
  assert.equal(V.versionDue(1000, 0, 1059), false);
  assert.equal(V.versionDue(5000, 5, 1000), true);
});

const K = await import('../src/sections/pro/pro-bin-keys.ts');
const key = (name, mods = {}) => K.panelKey({ key: name, ...mods });

test('the panel keys, and those left to the app', () => {
  assert.equal(key('ArrowUp'), 'move');
  assert.equal(key('PageDown', { shiftKey: true }), 'move');
  assert.equal(key('Enter'), 'open');
  assert.equal(key('Backspace'), 'remove');
  assert.equal(key('ArrowUp', { metaKey: true }), 'back');
  assert.equal(key('Delete'), 'remove');
  assert.equal(key('F2'), 'rename');
  assert.equal(key('z', { metaKey: true }), undefined);
  assert.equal(key('ArrowUp', { altKey: true }), undefined);
  assert.equal(key('Delete', { ctrlKey: true }), undefined);
  assert.equal(key('a'), undefined);
});

test('arrows, pages and ends move through the files', () => {
  const go = (name, at, columns = 1) => K.target(name, at, 10, columns, 4);
  assert.equal(go('ArrowDown', 0), 1);
  assert.equal(go('ArrowDown', 9), 9);
  assert.equal(go('ArrowUp', 0), 0);
  // One column has nothing to the sides.
  assert.equal(go('ArrowRight', 2), 2);
  assert.equal(go('ArrowDown', 1, 3), 4);
  assert.equal(go('ArrowDown', 8, 3), 8);
  assert.equal(go('ArrowUp', 1, 3), 1);
  assert.equal(go('ArrowRight', 2, 3), 3);
  assert.equal(go('Home', 5), 0);
  assert.equal(go('End', 5), 9);
  assert.equal(go('PageDown', 1), 5);
  assert.equal(go('PageUp', 1), 0);
  // Nothing chosen yet.
  assert.equal(go('ArrowDown', -1), 0);
  assert.equal(go('ArrowUp', -1), 9);
  assert.equal(K.target('ArrowDown', 0, 0, 1, 4), -1);
});

test('Shift keeps the first one and takes everything up to the new one', () => {
  const ids = [10, 20, 30, 40];
  assert.deepEqual(K.chosen(ids, 20, 40, true), [20, 30, 40]);
  assert.deepEqual(K.chosen(ids, 30, 10, true), [10, 20, 30]);
  assert.deepEqual(K.chosen(ids, 30, 40, false), [40]);
  assert.deepEqual(K.chosen(ids, 99, 40, true), [40]);
  assert.equal(K.neighbour(ids, [20, 30]), 40);
  assert.equal(K.neighbour(ids, [40]), 30);
  assert.equal(K.neighbour(ids, ids), undefined);
});

test('files are read row by row, however they lie', () => {
  const boxes = [
    { id: 3, left: 0, top: 100 },
    { id: 2, left: 90, top: 4 },
    { id: 1, left: 0, top: 0 },
  ];
  assert.deepEqual(K.readingOrder(boxes), { ids: [1, 2, 3], columns: 2 });
  assert.deepEqual(K.readingOrder([]), { ids: [], columns: 1 });
});

test('a frame drawn over the pictures takes what it touches', () => {
  const boxes = [
    { id: 1, left: 0, top: 0, width: 50, height: 40 },
    { id: 2, left: 60, top: 0, width: 50, height: 40 },
  ];
  assert.deepEqual(K.touched(boxes, { x: 70, y: 30 }, { x: 40, y: 10 }), [1, 2]);
  assert.deepEqual(K.touched(boxes, { x: 52, y: 0 }, { x: 58, y: 40 }), []);
  assert.deepEqual(K.touched(boxes, { x: 10, y: 10 }, { x: 10, y: 10 }), []);
});
