import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const { placed, visiblePart, around } = await import('../src/sections/editor/editor-hole.ts');
const wide = { Width: 1920, Height: 1080 };
const tall = { Width: 1080, Height: 1920 };
const near = (got, want) => {
  for (const k in want) assert.ok(Math.abs(got[k] - want[k]) < 1e-4, JSON.stringify([got, want]));
};
test('the clear area matches the clip on any canvas', () => {
  near(placed({ X: 0.5, Y: 0.5, Scale: 1 }, wide, wide), { left: 0, top: 0, width: 1, height: 1 });
  // 0.78 of a 1080 canvas is 842 by 474 pixels.
  near(placed({ X: 0.5, Y: 0.44375, Scale: 0.78 }, wide, tall), {
    left: 0.11,
    width: 0.78,
    top: 0.32036,
    height: 0.2468,
  });
});
test('a zoomed clip keeps its full size behind and is cleared only on the canvas', () => {
  const whole = placed({ X: 0.5, Y: 0.5, Scale: 2 }, wide, wide);
  near(whole, { left: -0.5, top: -0.5, width: 2, height: 2 });
  near(visiblePart(whole), { left: 0, top: 0, width: 1, height: 1 });
  near(visiblePart(placed({ X: 0, Y: 0.5, Scale: 1 }, wide, wide)), { left: 0, width: 0.5 });
});
test('the cut keeps everything outside the box', () => {
  const css = around({ left: 0.25, top: 0.5, width: 0.5, height: 0.25 }, '%');
  assert.ok(css.startsWith('polygon(evenodd, 0 0, 100% 0'));
  assert.ok(css.includes('25% 50%, 75% 50%, 75% 75%, 25% 75%, 25% 50%'));
});
