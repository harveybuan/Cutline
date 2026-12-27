import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const T = await import('../src/sections/agent/terminal-width.ts');

test('the terminal opens at a share of the window until it is dragged', () => {
  assert.equal(T.widthIn(0, 1440), 461);
  assert.equal(T.widthIn(0, 1100), 400);
  assert.equal(T.widthIn(0, 3000), 620);
});

test('a dragged width stays inside its limits and leaves room for the editor', () => {
  assert.equal(T.widthIn(700, 1600), 700);
  assert.equal(T.widthIn(50, 1600), T.NARROWEST);
  assert.equal(T.widthIn(5000, 1600), 1600 - T.EDITOR);
  // A smaller window takes the room for now and does not change what was chosen.
  assert.equal(T.widthIn(700, 1100), 1100 - T.EDITOR);
  assert.equal(T.widthIn(700, 1600), 700);
  // Even a very small window keeps a terminal that can be read.
  assert.equal(T.widthIn(700, 600), T.NARROWEST);
});

test('the right panels stay when there is room beside the terminal', () => {
  assert.equal(T.crowded(false, 700, 1100), false);
  assert.equal(T.crowded(true, 460, 1920), false);
  assert.equal(T.crowded(true, 900, 1920), false);
  assert.equal(T.crowded(true, 1100, 1920), true);
  assert.equal(T.crowded(true, 460, 1280), true);
});

test('odd values in storage fall back to the usual width', () => {
  assert.equal(T.readWidth('640'), 640);
  for (const bad of [null, '', 'x', '-4', 'NaN', 'Infinity', '{}'])
    assert.equal(T.readWidth(bad), 0);
});
