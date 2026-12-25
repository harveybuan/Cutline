import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const L = await import('../src/sections/editor/editor-links.ts');
const video = { Id: 'v', Width: 10, Height: 10, HasAudio: true, Duration: 100, Peaks: [1] };
const art = {
  Id: 'p',
  Width: 10,
  Height: 10,
  HasAudio: false,
  Still: true,
  Duration: 3600,
  Peaks: [],
};
const clip = (Id, AssetId, Track, Start, Duration, Offset = 0, more = {}) => ({
  Id,
  AssetId,
  Track,
  Start,
  Duration,
  Offset,
  Volume: 0.8,
  FadeIn: 0,
  FadeOut: 0,
  Text: '',
  ...more,
});
const project = (...Clips) => ({ Assets: [video, art], Clips });
const of = (p, part) => p.Clips.filter((c) => c.Part === part);

test('a video becomes linked picture and sound clips and nothing else changes', () => {
  const p = L.separate(project(clip('a', 'v', 1, 2, 5, 30, { Enter: 'pop', FadeIn: 1 })));
  const [sound, picture] = p.Clips;
  assert.deepEqual([picture.Id, picture.Part, picture.Track], ['a', 'video', 1]);
  assert.deepEqual([sound.Part, sound.Track, sound.Volume, sound.FadeIn], ['audio', 0, 0.8, 1]);
  assert.deepEqual([sound.Start, sound.Offset, sound.Duration, sound.Enter], [2, 30, 5, '']);
  assert.ok(sound.Link && sound.Link === picture.Link);
  assert.equal(L.separate(p), p);
  const still = project(clip('x', 'p', 0, 0, 5));
  assert.equal(L.separate(still), still);
});
test('sound gets a track below its picture without disturbing artwork', () => {
  const p = L.separate(
    project(clip('bg', 'p', 0, 0, 30), clip('a', 'v', 1, 3, 5), clip('b', 'v', 1, 8, 5, 50))
  );
  assert.deepEqual(
    of(p, 'audio').map((c) => c.Track),
    [0, 0]
  );
  assert.deepEqual(
    of(p, 'video').map((c) => c.Track),
    [2, 2]
  );
  assert.equal(p.Clips.find((c) => c.Id === 'bg').Track, 1);
  // Dissolving pictures share a track, and so does their sound. Stacked pictures do not.
  const over = L.separate(project(clip('a', 'v', 1, 0, 5), clip('b', 'v', 1, 4, 5, 50)));
  assert.deepEqual(
    of(over, 'audio').map((c) => c.Track),
    [0, 0]
  );
  const stack = L.separate(project(clip('a', 'v', 1, 0, 5), clip('b', 'v', 2, 0, 5, 50)));
  assert.equal(new Set(stack.Clips.map((c) => c.Track)).size, 4);
  // With every track in use the clip stays whole.
  const full = project(clip('a', 'v', 0, 0, 5), clip('t', 'p', 15, 0, 5));
  assert.equal(L.separate(full), full);
});
test('linked clips move, trim, split, copy and go together until they are unlinked', () => {
  const { Clips } = L.separate(project(clip('a', 'v', 1, 2, 6, 30)));
  const a = Clips[1];
  const times = (list) => list.map((c) => [c.Start, c.Offset, c.Duration]);
  assert.deepEqual(times(L.follow(Clips, { ...a, Start: 4, Track: 5 })), [
    [4, 30, 6],
    [4, 30, 6],
  ]);
  assert.equal(L.follow(Clips, { ...a, Start: 4, Track: 5 })[0].Track, 0);
  assert.deepEqual(times(L.follow(Clips, { ...a, Start: 3, Offset: 31, Duration: 5 })), [
    [3, 31, 5],
    [3, 31, 5],
  ]);
  const cut = L.splitLinked(Clips, a, 4);
  assert.deepEqual(times(cut), [
    [2, 30, 2],
    [4, 32, 4],
    [2, 30, 2],
    [4, 32, 4],
  ]);
  assert.ok(
    cut[0].Link === cut[2].Link && cut[1].Link === cut[3].Link && cut[0].Link !== cut[1].Link
  );
  assert.equal(L.removeLinked(cut, cut[3]).length, 2);
  const copy = L.copyLinked(Clips, a);
  assert.deepEqual(
    copy.map((c) => [c.Part, c.Start]),
    [
      ['audio', 8],
      ['video', 8],
    ]
  );
  assert.ok(copy[0].Link === copy[1].Link && copy[0].Link !== a.Link);
  const free = L.unlink(Clips, a);
  assert.deepEqual(times(L.follow(free, { ...free[1], Start: 9 })), [
    [2, 30, 6],
    [9, 30, 6],
  ]);
  assert.equal(L.removeLinked(free, free[1]).length, 1);
});
test('swaps and dissolves carry the sound', () => {
  const { Clips } = L.separate(project(clip('a', 'v', 1, 0, 4), clip('b', 'v', 1, 4, 6, 50)));
  const id = (list, name) => list.find((c) => c.Id === name);
  const swapped = L.swapLinked(Clips, id(Clips, 'a'), id(Clips, 'b'));
  for (const name of ['a', 'b'])
    assert.equal(L.partners(swapped, id(swapped, name))[0].Start, id(swapped, name).Start);
  assert.equal(id(swapped, 'a').Start, 6);
  const mixed = L.dissolveLinked(Clips, id(Clips, 'b'), id(Clips, 'a'));
  const b = mixed.at(-1);
  assert.deepEqual([b.Id, b.Start, b.FadeIn], ['b', 3, 1]);
  assert.deepEqual([L.partners(mixed, b)[0].Start, L.partners(mixed, b)[0].FadeIn], [3, 1]);
});
test('YouTube plays as loud as the sound clip that matches the picture', () => {
  const { Clips } = L.separate(project(clip('a', 'v', 1, 2, 6, 30)));
  const on = () => 1;
  assert.equal(L.loudness(Clips, Clips[1], on), 0.8);
  assert.equal(L.loudness([Clips[1]], Clips[1], on), 0);
  assert.equal(L.loudness([{ ...Clips[0], Start: 9 }, Clips[1]], Clips[1], on), 0);
  assert.equal(L.loudness([clip('w', 'v', 1, 2, 6, 30)], clip('w', 'v', 1, 2, 6, 30), on), 0.8);
});
