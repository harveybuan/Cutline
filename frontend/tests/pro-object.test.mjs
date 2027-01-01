import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const M = await import('../src/sections/pro/pro-object-model.ts');

const empty = { clip: 1, time: 2, clicks: [] };

test('the first click belongs to the object, whatever is held down', () => {
  const one = M.withClick(empty, [10, 20], true);
  assert.deepEqual(one.clicks, [[10, 20, 1]]);
  const two = M.withClick({ ...one, part: 2 }, [30, 40], true);
  assert.deepEqual(two.clicks[1], [30, 40, 0]);
  assert.equal(two.part, undefined);
});
test('a box can be drawn from any corner and begins anew', () => {
  const clicked = M.withClick(empty, [10, 20], false);
  const box = M.withBox(clicked, [
    [90, 10],
    [20, 10],
    [20, 60],
    [90, 60],
  ]);
  assert.deepEqual(box.clicks, [
    [20, 10, 2],
    [90, 60, 3],
  ]);
});
test('a box on a turned clip is the one around its corners', () => {
  // A square on the page, on a clip turned by 45 degrees: two of its corners lie level.
  const box = M.withBox(empty, [
    [0, 50],
    [50, 0],
    [100, 50],
    [50, 100],
  ]);
  assert.deepEqual(box.clicks, [
    [0, 0, 2],
    [100, 100, 3],
  ]);
});
test('going back takes one click, or the box as a whole', () => {
  const box = M.withBox(empty, [
    [0, 0],
    [50, 50],
  ]);
  const more = M.withClick(box, [5, 5], true);
  assert.deepEqual(M.withoutLast(more).clicks, box.clicks);
  assert.deepEqual(M.withoutLast(box).clicks, []);
  assert.deepEqual(M.withoutLast(empty).clicks, []);
});
test('there are never more clicks than the model takes', () => {
  let choice = empty;
  for (let i = 0; i < 30; i += 1) choice = M.withClick(choice, [i, i], false);
  assert.equal(choice.clicks.length, M.MOST);
});
test('only a single click can be read smaller or larger', () => {
  const found = (part) => ({ outlines: [], share: 0, good: 1, part });
  assert.equal(M.otherPart(found(0), 1), 1);
  assert.equal(M.otherPart(found(0), -1), undefined);
  assert.equal(M.otherPart(found(2), 1), undefined);
  assert.equal(M.otherPart(found(null), 1), undefined);
  assert.equal(M.otherPart(undefined, 1), undefined);
});
test('a choice is only for its clip and moment', () => {
  assert.ok(M.fits(empty, 1, 2));
  assert.ok(!M.fits(empty, 1, 2.04));
  assert.ok(!M.fits(empty, 3, 2));
  assert.ok(!M.fits(undefined, 1, 2));
});

test('names of what was found stay in the picture and do not hide each other', () => {
  const all = M.namePlaces(
    [
      [10, -20],
      [12, -18],
      [900, 50],
      [20, 2000],
    ],
    640,
    360
  );
  for (const [x, y] of all)
    assert.ok(x >= 0 && y >= 0 && x + M.NAME[0] <= 640 && y + M.NAME[1] <= 360, `${x} ${y}`);
  const apart = ([a, b], [c, d]) => Math.abs(a - c) >= M.NAME[0] || Math.abs(b - d) >= M.NAME[1];
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(apart(a, b))));
  for (const tops of [
    [
      [10, 330],
      [10, 330],
      [10, 330],
    ],
    [
      [600, 358],
      [600, 358],
    ],
  ]) {
    const near = M.namePlaces(tops, 640, 360);
    near.forEach((a, i) => near.slice(i + 1).forEach((b) => assert.ok(apart(a, b), `${a} ${b}`)));
    for (const [x, y] of near) assert.ok(y >= 0 && y + M.NAME[1] <= 360 && x + M.NAME[0] <= 640);
  }
  // A picture too small for names must not hang the page.
  assert.equal(
    M.namePlaces(
      [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      40,
      10
    ).length,
    3
  );
  assert.deepEqual(M.cornersOf({ kind: 'dog', sure: 1, box: [1, 2, 3, 4] }), [
    [1, 2],
    [3, 2],
    [3, 4],
    [1, 4],
  ]);
});
