import test from 'node:test';
import assert from 'node:assert/strict';
import { setMark } from '../src/sections/discovery/marks.ts';

test('marks keep millisecond precision and either order', () => {
  const a = setMark({ id: '' }, 'v', 'from', 50.12345);
  assert.deepEqual(a, { id: 'v', from: 50.123, to: undefined });
  assert.deepEqual(setMark(a, 'v', 'to', 55), { id: 'v', from: 50.123, to: 55 });
  const b = setMark(setMark({ id: '' }, 'v', 'to', 9), 'v', 'from', 4);
  assert.deepEqual(b, { id: 'v', from: 4, to: 9 });
});
test('a mark past the other end starts a new range', () => {
  const range = { id: 'v', from: 10, to: 20 };
  assert.deepEqual(setMark(range, 'v', 'from', 30), { id: 'v', from: 30, to: undefined });
  assert.deepEqual(setMark(range, 'v', 'to', 5), { id: 'v', from: undefined, to: 5 });
});
test('marks never carry over to the next video', () => {
  const next = setMark({ id: 'v', from: 10, to: 20 }, 'w', 'to', 40);
  assert.deepEqual(next, { id: 'w', from: undefined, to: 40 });
});
