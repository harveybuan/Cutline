import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const { asClip, lineUp, overlap } = await import('../src/sections/pro/pro-lineup.ts');

const T = 254_016_000_000;
const clip = (id, item, start, length, more = {}) => ({
  clip: id,
  item,
  start: start * T,
  duration: length * T,
  end: (start + length) * T,
  sourceIn: 7 * T,
  enabled: true,
  ...more,
});
const track = (...items) => ({ enabled: true, items });
const videos = [
  { item: 1, video: 'aaaaaaaaaaa', shift: 2, linked: false },
  { item: 2, video: 'bbbbbbbbbbb', shift: 0, linked: false },
  { item: 3, video: 'ccccccccccc', shift: 0, linked: true },
];
test('the video under the playhead plays and the one after it gets ready', () => {
  const sequence = {
    video: [
      track(clip(10, 1, 0, 5), clip(11, 3, 5, 5), clip(12, 2, 10, 5)),
      track(clip(13, 2, 3, 1), clip(14, 9, 0, 2)),
    ],
  };
  const at = (time) => {
    const { now, next } = lineUp(sequence, videos, time);
    return [now?.clip.clip, next?.clip.clip];
  };
  assert.deepEqual(at(1), [10, 13]);
  // The higher track covers the lower one.
  assert.deepEqual(at(3.5), [13, 12]);
  // Its own file is there, so the engine shows it.
  assert.deepEqual(at(6), [undefined, 12]);
  assert.deepEqual(at(10), [12, undefined]);
  assert.deepEqual(at(20), [undefined, undefined]);
});
test('hidden tracks and switched off clips are never played', () => {
  const off = { video: [track(clip(10, 1, 0, 5, { enabled: false }))] };
  const hidden = { video: [{ enabled: false, items: [clip(10, 1, 0, 5)] }] };
  for (const sequence of [off, hidden, undefined])
    assert.deepEqual(lineUp(sequence, videos, 1), { now: undefined, next: undefined });
});
test('the player gets the times of the edit in seconds', () => {
  const { now } = lineUp({ video: [track(clip(10, 1, 4, 5))] }, videos, 4);
  const { clip: shown, asset } = asClip(now);
  assert.deepEqual([shown.Start, shown.Offset, shown.Duration], [4, 7, 5]);
  assert.deepEqual([asset.YouTube, asset.Shift], ['aaaaaaaaaaa', 2]);
});
test('an enlarged video is cut off where the viewer ends', () => {
  const viewer = { left: 300, top: 100, width: 600, height: 400 };
  const enlarged = { left: -500, top: -200, width: 2400, height: 1350 };
  assert.deepEqual(overlap(enlarged, viewer), viewer);
  const corner = { left: 850, top: 450, width: 200, height: 200 };
  assert.deepEqual(overlap(corner, viewer), { left: 850, top: 450, width: 50, height: 50 });
  assert.equal(overlap({ left: 0, top: 0, width: 10, height: 10 }, viewer), undefined);
});
