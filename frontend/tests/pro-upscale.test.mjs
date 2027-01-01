import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WAYS,
  pixels,
  timeText,
  sizeText,
  isUpscale,
  isAwaited,
  requestOf,
  startWishes,
} from '../src/sections/pro/pro-upscale-model.ts';

test('the work is asked for without the place that was looked at', () => {
  assert.deepEqual(requestOf(startWishes), { times: 2, way: 'model', strength: 100 });
  assert.deepEqual(requestOf({ ...startWishes, times: 4, way: 'fast', strength: 40, x: 0.1 }), {
    times: 4,
    way: 'fast',
    strength: 40,
  });
});

test('time and room are told in round numbers', () => {
  assert.deepEqual([0.4, 12, 49, 60, 100, 1800, 9000, 72000].map(timeText), [
    '5 seconds',
    '15 seconds',
    '50 seconds',
    'a minute',
    '2 minutes',
    '30 minutes',
    '2.5 hours',
    '20 hours',
  ]);
  assert.deepEqual([1000, 99.5e6, 1.23e9, 42e9].map(sizeText), [
    '1 MB',
    '100 MB',
    '1.2 GB',
    '42 GB',
  ]);
  assert.equal(pixels({ width: 2560, height: 1440 }), '2560 × 1440');
});

test('only these jobs can wait', () => {
  assert.ok(isUpscale({ label: 'Upscale beach.mov' }));
  assert.ok(!isUpscale({ label: 'Rasterize Upscale' }));
});

test('agents can ask for what the window offers', () => {
  const path = new URL('../../src-tauri/src/modules/agents/tools.json', import.meta.url);
  const tool = JSON.parse(readFileSync(path, 'utf8')).find((t) => t.name === 'upscale_clip');
  const { way, times } = tool.inputSchema.properties;
  assert.deepEqual(
    way.enum,
    WAYS.map(([id]) => id)
  );
  assert.deepEqual(times.enum, [2, 4]);
});

test('only jobs somebody began are shown above the timeline', () => {
  for (const label of ['Upscale a.mp4', 'Rasterize a.mp4', 'Track Person'])
    assert.ok(isAwaited({ label }));
  for (const label of ['Peaks a.mp4', 'Analyze Upscale', 'Upscaled.mov'])
    assert.ok(!isAwaited({ label }));
});
