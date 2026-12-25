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
test('timeline waits for YouTube to buffer, then follows the time it reached', async () => {
  const { EditorClock } = await import('../src/sections/editor/editor-clock.ts');
  const clock = new EditorClock();
  clock.play(100);
  run(1000);
  assert.equal(clock.read(), 1);
  clock.hold(true);
  run(5000);
  assert.equal(clock.read(), 1);
  clock.hold(false);
  run(500);
  assert.equal(clock.read(), 1.5);
  clock.follow(1.2);
  run(100);
  assert.ok(Math.abs(clock.read() - 1.3) < 1e-9);
  clock.stop();
  clock.follow(50);
  assert.ok(clock.read() < 2);
});
test('three hours of screen frames add no drift', async () => {
  const { EditorClock } = await import('../src/sections/editor/editor-clock.ts');
  const clock = new EditorClock();
  const started = now;
  clock.play(86400);
  for (let i = 0; i < 3 * 3600 * 60; i++) run(1000 / 60);
  // A last frame long enough that the clock is sure to report it.
  run(20);
  assert.ok(Math.abs(clock.read() - (now - started) / 1000) < 0.001);
  assert.ok(Math.abs(clock.read() - (3 * 3600 + 0.02)) < 0.001);
  clock.stop();
});
