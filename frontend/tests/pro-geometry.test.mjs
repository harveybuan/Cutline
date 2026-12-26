import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const G = await import('../src/sections/pro/pro-geometry.ts');

const near = (got, want) =>
  got.forEach((n, i) => assert.ok(Math.abs(n - want[i]) < 1e-6, `${got} is not ${want}`));
const t = (more = {}) => ({
  position: [500, 400],
  anchor: [0, 0],
  scale: 150,
  scaleWidth: 150,
  rotation: 0,
  par: 1,
  fit: 1,
  ...more,
});

// The numbers come from pictures the engine drew of a 640 x 360 file.
test('a clip is placed where the engine draws it', () => {
  near(G.apply(G.matrixOf(t()), [640, 360]), [1460, 940]);
  near(G.apply(G.matrixOf(t({ rotation: 90 })), [640, 360]), [-40, 1360]);
});

test('a matrix is undone by its inverse and joined in order', () => {
  const m = G.matrixOf(t({ rotation: 33, anchor: [20, 30] }));
  near(G.apply(G.invert(m), G.apply(m, [12, 34])), [12, 34]);
  near(G.apply(G.join(G.scaling(0.5), m), [20, 30]), [250, 200]);
});

test('the natural size is read from what the engine reports about a file', () => {
  assert.deepEqual(G.sizeOf('1920 x 1080 (1.0000)'), { width: 1920, height: 1080, par: 1 });
  assert.deepEqual(G.sizeOf('1440 x 1080 (1.3333)'), { width: 1440, height: 1080, par: 1.3333 });
  assert.deepEqual(G.sizeOf('640 x 360'), { width: 640, height: 360, par: 1 });
  assert.equal(G.sizeOf('none'), undefined);
});

test('a corner drag scales evenly, or each side by itself', () => {
  const start = t({ scale: 100, scaleWidth: 100, position: [0, 0] });
  assert.deepEqual(G.scaled(start, [100, 100], [200, 200], true), { scale: 200, scaleWidth: 200 });
  assert.deepEqual(G.scaled(start, [100, 100], [300, 50], false), { scale: 50, scaleWidth: 300 });
  // A corner on the anchor cannot scale anything.
  assert.deepEqual(G.scaled(start, [0, 0], [9, 9], true), { scale: 100, scaleWidth: 100 });
});

test('turning follows the pointer and snaps to 15 degrees', () => {
  assert.equal(G.turned(10, [0, 0], [1, 0], [0, 1], false), 100);
  assert.equal(G.turned(0, [0, 0], [1, 0], [1, 0.3], true), 15);
  // Crossing the back of the circle does not jump a whole turn.
  assert.equal(G.turned(0, [0, 0], [-1, 0.0175], [-1, -0.0175], false), 2);
});

test('shift keeps a move on one axis', () => {
  assert.deepEqual(G.axis([9, 3], true), [9, 0]);
  assert.deepEqual(G.axis([2, -8], true), [0, -8]);
  assert.deepEqual(G.axis([2, -8], false), [2, -8]);
});

const corner = (p) => ({ p, in: [0, 0], out: [0, 0] });
const square = {
  closed: true,
  vertices: [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ].map(corner),
};

test('a mask path is drawn with its tangents', () => {
  const d = G.pathData(square, G.scaling(2));
  assert.ok(d.startsWith('M0 0C0 0 20 0 20 0'));
  assert.ok(d.endsWith('0 0Z'));
});

test('a click on a path finds the segment and the place along it', () => {
  const hit = G.nearest(square, [10, 2.5]);
  assert.equal(hit.after, 1);
  assert.ok(Math.abs(hit.split - 0.33) < 0.05);
});

test('a dragged box is its centre and size whichever way it was drawn', () => {
  assert.deepEqual(G.box([30, 40], [10, 10]), { center: [20, 25], size: [20, 30] });
});

test('a title layer lands on the corners the engine reports', () => {
  const layer = t({ position: [510, 510], scale: 150, scaleWidth: 120, rotation: 30 });
  near(
    G.apply(G.matrixOf(layer), [-100, -50]).map((n) => Math.round(n * 1000)),
    [443577, 385048]
  );
});

test('a moved clip catches on the nearest guide, each way on its own', () => {
  const lines = { x: [0, 100], y: [50] };
  // The left edge is 3 short of the guide at 100, the middle row 40 away from 50.
  assert.deepEqual(G.snapMove([7, 2], [[90, 110, 130], [90]], lines, 4), [10, 2]);
  assert.deepEqual(G.snapMove([0, -38], [[500], [90]], lines, 4), [0, -40]);
  assert.deepEqual(G.snapMove([1, 1], [[500], [500]], lines, 4), [1, 1]);
});
