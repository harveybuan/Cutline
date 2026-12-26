import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const { joined, upcoming } = await import('../src/sections/editor/editor-cues.ts');
const clip = (Id, Start, Duration, Offset, AssetId = 'a') => ({
  Id,
  AssetId,
  Start,
  Duration,
  Offset,
});
test('the next clip is the one after the playhead, in timeline order', () => {
  const clips = [clip('c', 10, 5, 90), clip('a', 0, 5, 20), clip('b', 5, 5, 54)];
  assert.equal(upcoming(clips, clips[1], 2).Id, 'b');
  assert.equal(upcoming(clips, clips[2], 7).Id, 'c');
  assert.equal(upcoming(clips, clips[0], 12), undefined);
  // In a gap or on an opening card, the first clip still ahead gets ready.
  assert.equal(upcoming([clip('x', 3, 2, 0)], undefined, 1).Id, 'x');
});
test('a split shot plays on, and the clip after it is prepared instead', () => {
  const one = clip('one', 0, 4, 10);
  const two = clip('two', 4, 4, 14);
  const far = clip('far', 8, 4, 60);
  assert.ok(joined(one, two) && !joined(two, far));
  assert.ok(!joined(one, { ...two, AssetId: 'b' }) && !joined(one, { ...two, Start: 4.5 }));
  assert.equal(upcoming([one, two, far], one, 1).Id, 'far');
});
