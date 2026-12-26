import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './extensionless.mjs';
const { pose, covered } = await import('../src/sections/editor/editor-motion.ts');
test('the preview follows the same positions as the export', () => {
  const cases = JSON.parse(readFileSync('../tests/motion.json', 'utf8'));
  assert.equal(cases.length, 40);
  for (const c of cases) {
    const at = pose({ ...c, Start: 7 }, 7 + c.Frame / 30);
    for (const [got, want] of [
      [at.scale, c.Scale],
      [at.x, c.X],
      [at.y, c.Y],
    ])
      assert.ok(Math.abs(got - want) < 1e-5, JSON.stringify([c, at]));
  }
});
test('a video keeps its shape on any canvas and is cut at the edges', () => {
  const wide = { Width: 1920, Height: 1080 };
  const tall = { Width: 1080, Height: 1920 };
  const near = (got, want) => {
    for (const k in want) assert.ok(Math.abs(got[k] - want[k]) < 1e-4, JSON.stringify([got, want]));
  };
  near(covered({ X: 0.5, Y: 0.5, Scale: 1 }, wide, wide), { left: 0, top: 0, width: 1, height: 1 });
  // 0.78 of a 1080 canvas is 842 by 474 pixels.
  near(covered({ X: 0.5, Y: 0.44375, Scale: 0.78 }, wide, tall), {
    left: 0.11,
    width: 0.78,
    top: 0.32036,
    height: 0.2468,
  });
  near(covered({ X: 0, Y: 0.5, Scale: 1 }, wide, wide), { left: 0, width: 0.5 });
});
