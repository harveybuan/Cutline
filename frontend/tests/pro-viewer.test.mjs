import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const V = await import('../src/sections/pro/pro-viewer-math.ts');
const T = await import('../src/sections/pro/pro-viewer-transport-math.ts');
const R = await import('../src/sections/pro/pro-viewer-range.ts');

const px = (...values) => new Uint8ClampedArray(values);
// One opaque pixel and one half see-through, as the engine sends them: colour already dimmed.
const two = px(200, 100, 50, 255, 40, 20, 10, 128);

test('the plain picture is passed through untouched', () => {
  assert.equal(V.paint(two, 2, 'picture', false), two);
});

test('a channel is shown as grey', () => {
  assert.deepEqual([...V.paint(two, 2, 'red', false)], [200, 200, 200, 255, 40, 40, 40, 255]);
  assert.deepEqual([...V.paint(two, 2, 'blue', false)], [50, 50, 50, 255, 10, 10, 10, 255]);
  assert.deepEqual([...V.paint(two, 2, 'alpha', false)], [255, 255, 255, 255, 128, 128, 128, 255]);
});

test('the checkerboard shows only through see-through places', () => {
  const empty = new Uint8ClampedArray(32 * 4);
  const out = V.paint(empty, 16, 'picture', true);
  const at = (x) => out[x * 4];
  assert.notEqual(at(0), at(8));
  assert.equal(out[3], 255);
  assert.deepEqual([...V.paint(two, 2, 'picture', true).slice(0, 4)], [200, 100, 50, 255]);
});

test('a picked colour is the average of five by five pixels inside the picture', () => {
  const data = new Uint8ClampedArray(10 * 10 * 4);
  for (let i = 0; i < data.length; i += 4) data[i] = (i / 4) % 10 < 5 ? 0 : 100;
  // Columns 3 to 7: two dark and three light.
  assert.deepEqual(V.average(data, 10, 10, 5, 5), [60, 0, 0]);
  // At the edge only the part inside counts.
  assert.deepEqual(V.average(data, 10, 10, 0, 0), [0, 0, 0]);
});

test('a ruler labels far enough apart to be read', () => {
  assert.equal(V.rulerStep(1), 50);
  assert.equal(V.rulerStep(8), 10);
  assert.equal(V.rulerStep(0.1), 500);
});

test('the wheel zooms within 10 and 1600 percent, or down to fit', () => {
  assert.ok(V.wheelZoom(1, -10, 0.5) > 1);
  assert.ok(V.wheelZoom(1, 10, 0.5) < 1);
  assert.equal(V.wheelZoom(16, -500, 0.5), 16);
  assert.equal(V.wheelZoom(0.12, 500, 0.5), 0.1);
  assert.equal(V.wheelZoom(0.08, 500, 0.05), 0.05);
});

test('drawing quality', () => {
  assert.equal(V.drawScale('full', 0.1, 1920, 1080), 1);
  assert.equal(V.drawScale('quarter', 5, 1920, 1080), 0.25);
  assert.equal(V.drawScale('auto', 0.25, 1920, 1080), 0.25);
  assert.ok(Math.abs(V.drawScale('auto', 2, 1920, 1080) - 1280 / 1920) < 1e-9);
});

test('centre grids are lines across the frame', () => {
  assert.equal(V.gridLines('none', 90, 60).length, 0);
  assert.deepEqual(V.gridLines('cross', 90, 60), [
    [45, 0, 45, 60],
    [0, 30, 90, 30],
  ]);
  assert.equal(V.gridLines('thirds', 90, 60).length, 4);
  assert.equal(V.gridLines('golden', 90, 60).length, 4);
  assert.equal(V.gridLines('diagonals', 90, 60).length, 2);
});

test('stored settings that make no sense fall back', () => {
  assert.deepEqual(V.readSettings(null), V.DEFAULTS);
  assert.deepEqual(V.readSettings('{nonsense'), V.DEFAULTS);
  const kept = V.readSettings(
    JSON.stringify({
      zoom: 2,
      show: 'x',
      grid: 'golden',
      guides: [{ axis: 'x', at: 5 }, { at: 1 }],
    })
  );
  assert.equal(kept.zoom, 2);
  assert.equal(kept.show, 'picture');
  assert.equal(kept.grid, 'golden');
  assert.deepEqual(kept.guides, [{ axis: 'x', at: 5 }]);
});

test('Track Select Backward takes everything up to the time', () => {
  const track = (id, items, locked = false) => ({ id, locked, items });
  const clip = (clip, start) => ({ clip, start, duration: 10 });
  const sequence = {
    video: [track(1, [clip(1, 0), clip(2, 10), clip(3, 30)])],
    audio: [track(2, [clip(4, 5)]), track(3, [clip(5, 0)], true)],
  };
  assert.deepEqual(V.backwardFrom(sequence, 12), [1, 2, 4]);
  assert.deepEqual(V.backwardFrom(sequence, 12, 1), [1, 2]);
});

test('J and L double their speed, and turn round at normal speed', () => {
  assert.equal(V.shuttled(0, 1), 1);
  assert.equal(V.shuttled(1, 1), 2);
  assert.equal(V.shuttled(8, 1), 8);
  assert.equal(V.shuttled(4, -1), -1);
  assert.equal(V.shuttled(-2, -1), -4);
});

test('a loop runs between the marks, or over the whole file', () => {
  assert.deepEqual(V.loopSpan(0, 60, null, null, 30), [0, 60]);
  assert.deepEqual(V.loopSpan(0, 60, 10, 20, 25), [10, 20.04]);
  assert.deepEqual(V.loopSpan(0, 60, 10, null, 30), [10, 60]);
  // A mark out before the mark in makes no span.
  assert.deepEqual(V.loopSpan(0, 60, 30, 20, 30), [0, 60]);
});

test('the finer drawing qualities', () => {
  assert.equal(V.drawScale('eighth', 1, 1920, 1080), 0.125);
  assert.equal(V.drawScale('sixteenth', 1, 1920, 1080), 0.0625);
});

test('the new viewer settings are read, and nonsense falls back', () => {
  const kept = V.readSettings(
    JSON.stringify({ paused: 'eighth', snap: false, zoom: 16, sourceZoom: 0.1 })
  );
  assert.equal(kept.paused, 'eighth');
  assert.equal(kept.snap, false);
  assert.equal(kept.zoom, 16);
  assert.equal(kept.sourceZoom, 0.1);
  const bad = V.readSettings(JSON.stringify({ paused: 'x', snap: 'no', zoom: 40, sourceZoom: -1 }));
  assert.equal(bad.paused, 'auto');
  assert.equal(bad.snap, true);
  assert.equal(bad.zoom, 'fit');
  assert.equal(bad.sourceZoom, 'fit');
});

test('a guide is added by number only when it lies on the picture', () => {
  const size = { width: 1920, height: 1080 };
  assert.deepEqual(V.newGuide('x', ' 960 ', size), { axis: 'x', at: 960 });
  assert.deepEqual(V.newGuide('y', '0', size), { axis: 'y', at: 0 });
  for (const text of ['', ' ', 'abc', '-1', '1081', 'Infinity'])
    assert.equal(V.newGuide('y', text, size), undefined, text);
});

test('guide templates are saved by name, and damaged storage gives none', () => {
  const guides = [{ axis: 'x', at: 5 }];
  let list = V.saveTemplate([], ' Lower third ', guides);
  assert.deepEqual(list, [{ name: 'Lower third', guides }]);
  list = V.saveTemplate(list, 'Lower third', [{ axis: 'y', at: 9 }]);
  assert.equal(list.length, 1);
  assert.equal(list[0].guides[0].at, 9);
  assert.equal(V.saveTemplate(list, '  ', guides), list);
  assert.equal(V.saveTemplate(list, 'Empty', []), list);
  assert.deepEqual(V.readTemplates(JSON.stringify(list)), list);
  for (const text of [null, '{', '{}', '5', 'null', '[null, 1, {"name": 3}]'])
    assert.deepEqual(V.readTemplates(text), [], String(text));
  assert.deepEqual(V.readTemplates('[{"name":"a","guides":[{"axis":"z","at":1}]}]'), [
    { name: 'a', guides: [] },
  ]);
});

const edit = { playhead: 10, markIn: 4, markOut: 20, start: 0, end: 60, fps: 25 };
const rolls = { preroll: 2, postroll: 3, step: 5 };

test('the ways of playing a part', () => {
  assert.deepEqual(T.playRange('inToOut', edit, rolls), { from: 4, to: 20.04 });
  assert.deepEqual(T.playRange('rolls', edit, rolls), { from: 2, to: 23.04, rest: 20 });
  assert.deepEqual(T.playRange('toOut', edit, rolls), { from: 10, to: 20.04 });
  assert.deepEqual(T.playRange('around', edit, rolls), { from: 8, to: 13, rest: 10 });
});

test('playing a part stays inside the file and refuses an empty one', () => {
  const bare = { ...edit, markIn: null, markOut: null };
  assert.deepEqual(T.playRange('inToOut', bare, rolls), { from: 0, to: 60 });
  assert.deepEqual(T.playRange('rolls', bare, rolls), { from: 0, to: 60, rest: 60 });
  assert.deepEqual(T.playRange('around', { ...edit, playhead: 0.5 }, rolls), {
    from: 0,
    to: 3.5,
    rest: 0.5,
  });
  assert.equal(T.playRange('toOut', { ...edit, playhead: 30 }, rolls), undefined);
  assert.equal(T.playRange('inToOut', { ...edit, markIn: 30, markOut: 20 }, rolls), undefined);
  assert.equal(T.playRange('around', { ...edit, end: 0, playhead: 0 }, rolls), undefined);
});

test('preferences that make no sense fall back', () => {
  assert.deepEqual(T.readPrefs(undefined), { preroll: 2, postroll: 2, step: 5 });
  assert.deepEqual(
    T.readPrefs({ playback: { prerollSeconds: 0, postrollSeconds: 4, stepManyFrames: 10 } }),
    { preroll: 0, postroll: 4, step: 10 }
  );
  assert.deepEqual(
    T.readPrefs({ playback: { prerollSeconds: -1, postrollSeconds: 'x', stepManyFrames: 0 } }),
    { preroll: 2, postroll: 2, step: 5 }
  );
});

test('stepping moves by whole frames and stops at the ends', () => {
  assert.equal(T.stepFrames(1, 1, 25, 0, 10), 1.04);
  assert.equal(T.stepFrames(1.001, -5, 25, 0, 10), 0.8);
  assert.equal(T.stepFrames(0, -1, 25, 0, 10), 0);
  assert.equal(T.stepFrames(9.96, 3, 25, 0, 10), 9.96);
});

test('the format of an exported frame follows its name', () => {
  assert.equal(T.frameFormat('/a/b.PNG'), 'png');
  assert.equal(T.frameFormat('/a/b.jpg'), 'jpeg');
  assert.equal(T.frameFormat('/a/b.tif'), 'tiff');
  assert.equal(T.frameFormat('/a/b.bmp'), 'bmp');
  assert.equal(T.frameFormat('/a.png/b'), undefined);
});

test('placing the marked part takes the marked end with its own frame', () => {
  const source = { item: 3, start: 0, end: 1000, markIn: 100, markOut: 190 };
  assert.deepEqual(T.placeInput(source, 10, 500, false, 'picture'), {
    item: 3,
    time: 500,
    insert: false,
    sourceIn: 100,
    duration: 100,
    video: true,
    audio: false,
  });
  const whole = T.placeInput({ ...source, markIn: null, markOut: null }, 10, 0, true, 'sound');
  assert.deepEqual(
    [whole.sourceIn, whole.duration, whole.video, whole.audio],
    [0, 1000, false, true]
  );
  assert.equal(
    T.placeInput({ ...source, markIn: 500, markOut: 100 }, 10, 0, true, 'both'),
    undefined
  );
});

const bounds = { start: 0, end: 100 };
const marked = { start: 20, end: 60 };

test('trimming an end snaps to frames and keeps one frame', () => {
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'in', 14), { start: 30, end: 60 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'in', 999), { start: 50, end: 60 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'in', -999), { start: 0, end: 60 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'out', 16), { start: 20, end: 80 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'out', -999), { start: 20, end: 30 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'out', 999), { start: 20, end: 100 });
});

test('moving both marks keeps the length and stays in the file', () => {
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'move', 26), { start: 50, end: 90 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'move', 999), { start: 60, end: 100 });
  assert.deepEqual(R.adjustRange(bounds, marked, 10, 'move', -999), { start: 0, end: 40 });
});

test('a range that cannot be is left alone', () => {
  assert.equal(R.adjustRange(bounds, { start: 60, end: 60 }, 10, 'in', 1), undefined);
  assert.equal(R.adjustRange(bounds, { start: 0, end: 200 }, 10, 'out', 1), undefined);
  assert.equal(R.adjustRange(bounds, marked, 0, 'move', 1), undefined);
});

test('only the dragged marks are saved, and Out is the last frame itself', () => {
  assert.deepEqual(R.marksInput(7, { start: 30, end: 80 }, 'in', 10), { item: 7, in: 30 });
  assert.deepEqual(R.marksInput(7, { start: 30, end: 80 }, 'out', 10), { item: 7, out: 70 });
  assert.deepEqual(R.marksInput(7, { start: 30, end: 80 }, 'move', 10), {
    item: 7,
    in: 30,
    out: 70,
  });
});

test('the time ruler zooms, scrolls and follows the playhead', () => {
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} ${b}`));
  near(R.zoomView([0, 1], 'start', 0.25, 0.1), [0.25, 1]);
  near(R.zoomView([0, 1], 'end', -0.99, 0.1), [0, 0.1]);
  near(R.zoomView([0.2, 0.4], 'move', 5, 0.1), [0.8, 1]);
  near(R.zoomView([0.2, 0.4], 'move', -5, 0.1), [0, 0.2]);
  // Fewer than five frames long: nothing to zoom into.
  near(R.zoomView([0, 1], 'end', -0.5, 2), [0, 1]);
  near(R.followView([0.2, 0.4], 0.3), [0.2, 0.4]);
  near(R.followView([0.2, 0.4], 0.45), [0.45, 0.65]);
  near(R.followView([0.2, 0.4], 0.95), [0.8, 1]);
  near(R.followView([0.2, 0.4], 0.1), [0.1, 0.3]);
  assert.equal(R.frameTicks(30000 / 1001, 254016000000), 8475667200);
  assert.ok(R.tickStep(60, 600) * (600 / 60) >= 60);
  assert.ok(R.tickStep(0.5, 600) <= 0.1);
});
