// Timeline invariants shared by the visual controls and the renderer contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeClip,
  makeTitle,
  trim,
  split,
  move,
  dissolve,
  swapClips,
  toggleMuted,
  normaliseRange,
  mark,
  alpha,
  parseTime,
  formatTime,
  endOf,
  peaksInClip,
  canSplit,
  clipAt,
  projectEnd,
  timelineStep,
} from '../src/sections/editor/editor-timeline.ts';

const asset = {
  Id: 'A',
  Name: 'Screencast',
  Width: 1920,
  Height: 1080,
  Duration: 20,
  HasAudio: true,
  Peaks: [0.1, 0.9, 0.2, 0.8, 0.3, 0.7, 0.4, 0.6, 0.5, 0],
};
const clip = () => ({ ...makeClip(asset, 3, 1), Offset: 2, Duration: 10, FadeIn: 1, FadeOut: 2 });

test('start trim holds end stationary, cannot pull past source start or timeline zero', () => {
  const original = clip();
  const next = trim(original, 'left', -8, asset);
  assert.equal(next.Start, 1);
  assert.equal(next.Offset, 0);
  assert.equal(next.Duration, 12);
  assert.equal(endOf(next), endOf(original));
  assert.equal(original.Duration, 10);
  assert.equal(trim({ ...original, Start: 1 }, 'left', -5, asset).Start, 0);
});

test('end trim respects source length, minimum length and fades', () => {
  assert.equal(trim(clip(), 'right', 99, asset).Duration, 18);
  const tiny = trim(clip(), 'right', -20, asset);
  assert.equal(tiny.Duration, 0.05);
  assert.ok(tiny.FadeIn + tiny.FadeOut <= tiny.Duration);
  const title = trim(makeTitle(1, 2), 'left', -3);
  assert.equal(title.Start, 0);
  assert.equal(title.Offset, 0);
});

test('split preserves timing, offset, placement and external fades', () => {
  const source = clip();
  const [a, b] = split(source, 6);
  assert.equal(a.Id, source.Id);
  assert.notEqual(a.Id, b.Id);
  assert.equal(a.Duration, 3);
  assert.equal(b.Duration, 7);
  assert.equal(b.Offset, 5);
  assert.equal(b.Start, 6);
  assert.equal(a.FadeOut, 0);
  assert.equal(b.FadeIn, 0);
  assert.equal(a.FadeIn, 1);
  assert.equal(b.FadeOut, 2);
  assert.equal(canSplit(source, 3.03), false);
  assert.equal(split(source, 13).length, 1);
  assert.equal(split(makeTitle(1, 2), 2)[1].Offset, 0);
});

test('movement snaps either edge to nearest boundary, preserves source and bounds tracks', () => {
  const next = move(clip(), 5.96, 19, [6.4, 16, 17], 0.2);
  assert.equal(next.Start, 6);
  assert.equal(next.Offset, 2);
  assert.equal(next.Track, 15);
  assert.equal(move(clip(), -1, -1).Start, 0);
  assert.equal(move(clip(), 5.96, 1, [16], 0).Start, 5.96);
});

test('dissolve overlaps previous clip and uses the incoming fade without dimming outgoing picture', () => {
  const previous = clip();
  const incoming = makeClip(asset, 13, 1);
  const next = dissolve(incoming, previous);
  assert.equal(next.Start, 12);
  assert.equal(next.FadeIn, 1);
  assert.equal(alpha(next, 12.5), 0.5);
  assert.equal(alpha(next, 11), 0);
  assert.equal(alpha(next, 22), 1);
  assert.equal(alpha(next, endOf(next)), 0);
});

test('range markers remain ordered when deleting or shortening source, open end follows content', () => {
  assert.deepEqual(normaliseRange(5, 10, 8), { In: 5, Out: 8 });
  assert.deepEqual(normaliseRange(0, 0, 8), { In: 0, Out: 0 });
  assert.deepEqual(normaliseRange(7, 9, 5), { In: 0, Out: 0 });
  assert.deepEqual(mark({ In: 3, Out: 6 }, 'In', 7, 10), { In: 7, Out: 0 });
  assert.deepEqual(mark({ In: 3, Out: 6 }, 'Out', 2, 10), { In: 0, Out: 2 });
  assert.deepEqual(mark({ In: 3, Out: 6 }, 'Out', 10, 10), { In: 3, Out: 10 });
});

test('only real source peaks appear, with max pooling and trimmed offsets', () => {
  assert.deepEqual(peaksInClip(asset, { ...clip(), Offset: 4, Duration: 8 }, 2), [0.8, 0.7]);
  assert.deepEqual(
    peaksInClip(asset, { ...clip(), Offset: 4, Duration: 8 }, 4),
    [0.2, 0.8, 0.3, 0.7]
  );
  assert.deepEqual(peaksInClip({ ...asset, Peaks: [] }, clip(), 4), []);
});

test('top visible clip wins when choosing the playhead target across overlapping tracks', () => {
  const lower = clip();
  const upper = makeTitle(5, 2);
  const clips = [upper, lower];
  assert.equal(clipAt(clips, 6), upper);
  assert.equal(clipAt(clips, 3), lower);
  assert.equal(clipAt(clips, 13), undefined);
  assert.equal(projectEnd(clips), 13);
  assert.equal(projectEnd([]), 0);
});

test('time entry accepts seconds, mm:ss and hour timecodes and rejects non-normal input', () => {
  assert.equal(parseTime('02:15'), 135);
  assert.equal(parseTime('135.5'), 135.5);
  assert.equal(parseTime('01:02:03.120'), 3723.12);
  for (const text of ['', '-1', '5s', '12:72', '1::0', '1:60:00', 'Infinity', '0x10'])
    assert.equal(parseTime(text), undefined);
  assert.equal(formatTime(3599.9999), '01:00:00.000');
  assert.equal(formatTime(135), '02:15.000');
  assert.ok(timelineStep(0.1) * 0.1 >= 60);
});

test('swapping two adjacent clips preserves the track span, intervening gap and unrelated layers', () => {
  const a = clip();
  const b = makeClip(asset, 14, 1);
  const other = makeTitle(2, 2);
  const changed = swapClips([a, other, b], a, b);
  assert.equal(changed[0].Id, b.Id);
  assert.equal(changed[1], other);
  assert.equal(changed[2].Id, a.Id);
  assert.equal(changed[0].Start, 3);
  assert.equal(changed[2].Start, 24);
  assert.equal(changed[2].Offset, 2);
  assert.equal(endOf(changed[2]), endOf(b));
});

test('mute and unmute restore an uneven mix and preserve intentionally silent clips', () => {
  const a = { ...clip(), Volume: 0.38 };
  const b = { ...clip(), Volume: 0 };
  const c = { ...clip(), Track: 2, Volume: 1.45 };
  const remembered = new Map();
  const muted = toggleMuted([a, b, c], [a, b], remembered);
  assert.deepEqual(
    muted.map((x) => x.Volume),
    [0, 0, 1.45]
  );
  assert.deepEqual(
    toggleMuted(muted, muted.slice(0, 2), remembered).map((x) => x.Volume),
    [0.38, 0, 1.45]
  );
});
