import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
let now = 0;
let frame;
globalThis.requestAnimationFrame = (fn) => ((frame = fn), 1);
globalThis.cancelAnimationFrame = () => {};
performance.now = () => now;
const run = (ms) => {
  now += ms;
  frame(now);
};
test('the timeline keeps real time and stops exactly at the end', async () => {
  const { EditorClock } = await import('../src/sections/editor/editor-clock.ts');
  const clock = new EditorClock();
  clock.seek(2);
  clock.play(5);
  run(1000);
  assert.equal(clock.read(), 3);
  run(9000);
  assert.deepEqual([clock.read(), clock.running()], [5, false]);
});
