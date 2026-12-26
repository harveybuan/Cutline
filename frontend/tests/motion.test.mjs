import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './extensionless.mjs';
const { pose } = await import('../src/sections/editor/editor-motion.ts');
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
