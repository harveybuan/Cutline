import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register(
  'data:text/javascript,' +
    encodeURIComponent("export const resolve=(s,c,n)=>n(s==='./editor-timeline'?s+'.ts':s,c)")
);
let now = 0;
let frame;
globalThis.requestAnimationFrame = (fn) => ((frame = fn), 1);
globalThis.cancelAnimationFrame = () => {};
performance.now = () => now;
const run = (ms) => {
  now += ms;
  frame(now);
};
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
