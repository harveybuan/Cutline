import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const M = await import('../src/sections/pro/pro-follow-model.ts');

const mask = (effect, index, name) => ({ effect, mask: index, name });
test('pieces and holes of an object go together, drawn masks stay alone', () => {
  const all = M.objects([
    mask(1, 0, 'Object'),
    mask(1, 1, 'Object, hole'),
    mask(1, 2, 'Object 2'),
    mask(1, 3, 'Mask (1)'),
    mask(1, 4, 'Mask (1)'),
    mask(1, 5, 'Object'),
    mask(2, 0, 'Object'),
  ]);
  const seen = all.map((o) => [o.object, o.effect, o.masks.map((m) => m.mask)]);
  assert.deepEqual(seen, [
    [true, 1, [0, 1, 5]],
    [true, 1, [2]],
    [false, 1, [3]],
    [false, 1, [4]],
    [true, 2, [0]],
  ]);
  assert.equal(all[0].name, 'Object');
});
test('only other clips at the playhead can be attached, the highest first', () => {
  const item = (clip, start, end) => ({ clip, name: 'c' + clip, start, end });
  const video = [
    { name: 'V1', items: [item(1, 0, 100), item(2, 100, 200)] },
    { name: 'V2', items: [item(3, 20, 60)] },
    { name: 'V3', items: [item(4, 50, 90)] },
  ];
  const at = (time) => M.companions({ video }, 1, time).map((c) => c.clip);
  assert.deepEqual(at(55), [4, 3]);
  assert.deepEqual(at(60), [4]);
  assert.deepEqual(at(10), []);
  assert.deepEqual(M.companions(undefined, 1, 5), []);
});
