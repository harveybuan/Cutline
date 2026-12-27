import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const L = await import('../src/sections/live/live-moments.ts');

const moment = (Time, Score = 7) => ({
  Time,
  Start: Time - 20,
  End: Time + 15,
  Score,
  Chat: 45,
  Usual: 5,
  Louder: 0,
  Sounds: ['laughter'],
});
const clip = (Start, End) => ({ Path: `/${Start}.mp4`, Name: 'x', Start, End });

test('only strong moments that nobody saved are saved by themselves, and each once', () => {
  const all = [moment(100), moment(200, 3.2), moment(300), moment(400)];
  const times = (clips, tried = []) => L.due(all, clips, new Set(tried)).map((m) => m.Time);
  assert.deepEqual(times([]), [100, 300, 400]);
  // An agent or the user kept most of the second one, and only a bit of the third.
  assert.deepEqual(times([clip(275, 320), clip(405, 500)]), [100, 400]);
  assert.deepEqual(times([], [100, 400]), [300]);
  // Busy chat over nothing that can be heard is left to the user.
  assert.deepEqual(L.due([{ ...moment(100), Sounds: [] }], [], new Set()), []);
  assert.equal(L.due([{ ...moment(100), Sounds: [], Louder: 9 }], [], new Set()).length, 1);
});

test('a moment says why it stands out', () => {
  assert.deepEqual(L.reasons(moment(100)), ['Laughter', 'Chat ×9.0']);
  assert.deepEqual(L.reasons({ ...moment(1), Louder: 14, Chat: 2, Usual: 0, Sounds: [] }), [
    '+14 dB',
  ]);
  assert.deepEqual(L.reasons({ ...moment(1), Chat: 6, Usual: 5, Sounds: [] }), []);
});

test('a card quotes the words nearest to the peak', () => {
  const line = (Start, End, Text) => ({ Start, End, Text });
  const lines = [line(80, 84, 'So watch this.'), line(100, 103, 'No way!'), line(112, 115, 'Hm.')];
  // The peak lasts for five seconds.
  assert.equal(L.quoteOf(lines, 98), 'No way!');
  assert.equal(L.quoteOf(lines, 111), 'Hm.');
  assert.equal(L.quoteOf([], 98), '');
});

test('words are written down once, and a part of a known part is taken from it', async () => {
  const asked = [];
  let broken = false;
  const lines = [
    { Start: 10, End: 14, Text: 'one' },
    { Start: 20, End: 24, Text: 'two' },
  ];
  const spoken = L.remember(async (start, end, model) => {
    asked.push([start, end, model]);
    if (broken) throw Error('no');
    return { Language: 'en', Lines: lines };
  });
  const [all, late] = await Promise.all([spoken.read(5, 30, 'a'), spoken.read(18, 30, 'a')]);
  assert.deepEqual([all.Lines.length, late.Lines.map((l) => l.Text)], [2, ['two']]);
  assert.equal(late.Language, 'en');
  await spoken.read(5, 30, 'b');
  await spoken.read(4, 30, 'a');
  assert.deepEqual(asked, [
    [5, 30, 'a'],
    [5, 30, 'b'],
    [4, 30, 'a'],
  ]);
  // Another recording, and one that fails first.
  spoken.forget();
  broken = true;
  await assert.rejects(spoken.read(5, 30, 'a'));
  broken = false;
  assert.equal((await spoken.read(5, 30, 'a')).Lines.length, 2);
  assert.equal(asked.length, 5);
});

test('times and sizes read like on a player', () => {
  assert.equal(L.clockOf(65.9), '01:05');
  assert.equal(L.clockOf(3 * 3600 + 62), '3:01:02');
  assert.equal(L.clipName({ Start: 3725 }), 'Moment 1.02.05');
  assert.equal(L.clipName(moment(100)), 'Laughter 01.20');
  assert.equal(L.sizeOf(2_440_000_000), '2.4 GB');
  assert.equal(L.sizeOf(80_400_000), '80 MB');
});

test('odd wishes in storage fall back, and nothing records without agreement', async () => {
  const { readWishes } = await import('../src/sections/live/live.ts');
  const usual = { minutes: 1440, record: false, save: false, agreed: false, speech: '' };
  for (const bad of [null, 'x', '3', '{"minutes":7,"record":"yes"}'])
    assert.deepEqual(readWishes(bad), usual);
  assert.equal(readWishes('{"record":true}').record, false);
  assert.equal(readWishes('{"record":true,"agreed":true,"minutes":30}').record, true);
});
