import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  toldOf,
  withKind,
  colorsFor,
  previewOf,
  requestOf,
  startWishes,
} from '../src/sections/pro/pro-shapes-model.ts';

const traced = {
  svg: '',
  width: 9,
  height: 9,
  shapes: 6,
  layers: 6,
  dropped: 0,
  colors: ['#ffffff'],
  still: true,
};

test('the engine is asked only for what the kind of picture has', () => {
  assert.deepEqual(requestOf(startWishes), { kind: 'logo', detail: 50, alone: false });
  const picture = withKind(startWishes, 'picture');
  assert.deepEqual(requestOf(picture), { kind: 'picture', detail: 50, alone: false, colors: 12 });
  const ink = { ...withKind(picture, 'ink'), alone: true, colors: 4 };
  assert.deepEqual(requestOf(ink), { kind: 'ink', detail: 50, alone: false });
  for (const kind of ['logo', 'picture'])
    assert.ok(colorsFor(kind).includes(withKind(ink, kind).colors));
});

test('it says what becomes of the clip and of small shapes', () => {
  assert.match(toldOf(traced), /^6 shapes in 1 colour\. They take the place of the clip/);
  assert.match(toldOf({ ...traced, still: false }), /above the clip, for up to five seconds/);
  assert.match(
    toldOf({ ...traced, shapes: 400, layers: 80, dropped: 90 }),
    /the 90 smallest are left out/
  );
  assert.match(toldOf({ ...traced, shapes: 200, layers: 30 }), /they are 30 layers/);
});

test('a preview is a picture, whatever is in the file', () => {
  const url = previewOf('<svg fill="#ff0000"/>');
  assert.ok(url.startsWith('data:image/svg+xml') && !url.includes('#') && !url.includes('"'));
});

test('agents have the three tools', () => {
  const tools = JSON.parse(readFileSync('../src-tauri/src/modules/agents/tools.json', 'utf8'));
  const named = (name) => tools.find((tool) => tool.name === name).inputSchema;
  assert.deepEqual(named('vectorize').required, ['clip', 'time']);
  assert.deepEqual(named('rasterize').properties.size.enum, [0.5, 1, 2]);
  assert.deepEqual(named('restore_editable').required, ['clip']);
});
