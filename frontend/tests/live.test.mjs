import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const L = await import('../src/sections/live/live-moments.ts');
const S = await import('../src/sections/live/live-sense.ts');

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
  assert.equal(L.clipName(moment(100), 'funny'), 'Funny 01.20');
  assert.equal(L.sizeOf(2_440_000_000), '2.4 GB');
  assert.equal(L.sizeOf(80_400_000), '80 MB');
});

test('odd wishes in storage fall back, and nothing records without agreement', async () => {
  const { readWishes } = await import('../src/sections/live/live.ts');
  const usual = {
    minutes: 1440,
    record: false,
    save: false,
    agreed: false,
    speech: '',
    lively: true,
  };
  for (const bad of [null, 'x', '3', '{"minutes":7,"record":"yes"}'])
    assert.deepEqual(readWishes(bad), usual);
  assert.equal(readWishes('{"record":true}').record, false);
  assert.equal(readWishes('{"lively":false}').lively, false);
  assert.equal(readWishes('{"record":true,"agreed":true,"minutes":30}').record, true);
});

const line = (Start, Text, End = Start + 2) => ({ Start, End, Text });
const wrote = (Who, Text) => ({ Time: 100, Who, Text });
const laughed = { Time: 100, Sounds: ['laughter'] };
const silent = { Time: 100, Sounds: [] };

test('a moment gets a kind only when the evidence says so', () => {
  const kind = (m, lines = [], chat = []) => S.senseOf(m, lines, chat)?.Kind;
  assert.deepEqual(S.senseOf(laughed, [], [wrote('a', 'KEKW'), wrote('b', 'kekw!')]), {
    Kind: 'funny',
    Why: 'Laughter, and chat wrote KEKW',
  });
  assert.equal(kind(laughed, [line(96, 'So a horse walks into a bar.')]), 'joke');
  // A set-up with nobody laughing is no joke, and laughing chat is enough to make it one.
  assert.equal(kind(silent, [line(96, 'What do you call a fish?')]), undefined);
  const lol = ['a', 'b', 'c'].map((who) => wrote(who, 'LMAO'));
  assert.equal(kind(silent, [line(96, 'What do you call a fish?')], lol), 'joke');
  assert.equal(kind(silent, [line(98, 'What do you call that. Hahaha')], []), 'joke');
  assert.equal(kind(silent, [line(98, 'Let’s go!')]), 'hype');
  assert.equal(kind(silent, [line(98, 'Story time, chat.')]), 'story');
  assert.equal(kind(silent, [line(98, 'Thank you so much, that means a lot.')]), 'sweet');
  assert.equal(kind(silent, [line(98, 'This game is garbage, I am so done.')]), 'rage');
  assert.equal(kind({ Time: 100, Sounds: ['gasp'] }), 'shock');
  const chat = (text) => ['a', 'b', 'c'].map((who) => wrote(who, text));
  assert.equal(kind(silent, [], chat('F')), 'fail');
  assert.equal(kind(silent, [], chat('PogChamp')), 'hype');
  assert.equal(kind(silent, [], chat('<3')), 'sweet');
  assert.equal(kind(silent, [], chat('monkaS')), 'shock');
  // One person shouting it many times is one person.
  assert.equal(
    kind(
      silent,
      [],
      Array.from({ length: 30 }, () => wrote('a', 'KEKW KEKW'))
    ),
    undefined
  );
  // Weak or mixed evidence says nothing, and words far from the peak do not count.
  assert.equal(kind({ Time: 100, Sounds: ['shouting'] }), undefined);
  assert.equal(kind(laughed, [line(98, 'No way!')]), undefined);
  assert.equal(kind(silent, [line(30, 'Story time.')]), undefined);
  // Whole words only.
  assert.equal(kind(silent, [], chat('flawless lulls')), undefined);
  assert.equal(kind(silent, [line(98, 'Holyoke is a town.')]), undefined);
});

test('clear phrases propose a moment, and a detected one wins', () => {
  const lines = [
    line(50, 'So anyway.'),
    line(80, 'Watch this.'),
    line(100, 'No way!'),
    line(105, 'Oh my god.'),
    line(111, 'Okay.'),
    line(300, 'No way.'),
    line(500, 'Story time.'),
  ];
  const found = S.spokenMoments(lines, []);
  assert.deepEqual(
    found.map((m) => m.Time),
    [100, 500]
  );
  assert.deepEqual(found[0], {
    Time: 100,
    Start: 80,
    End: 117,
    Score: 3,
    Chat: 0,
    Usual: 0,
    Louder: 0,
    Sounds: [],
    Spoken: true,
  });
  assert.deepEqual(
    S.spokenMoments(lines, [{ Time: 130 }]).map((m) => m.Time),
    [500]
  );
  // Inside what is recorded, and at the ends of lines.
  const [near] = S.spokenMoments([line(5, 'That is so funny.')], [], { From: 2, To: 12 });
  assert.deepEqual([near.Start, near.End], [2, 12]);
  const [cut] = S.spokenMoments([line(79, 'First.', 82), line(101, 'I cannot believe it.')], []);
  assert.equal(cut.Start, 79);
});

test('words of two readings are put together once', () => {
  const old = [line(10, 'a'), line(57.5, 'half')];
  const fresh = [line(57.4, 'half a sentence'), line(70, 'b')];
  assert.deepEqual(
    S.joined(old, fresh, 57, 120).map((l) => l.Text),
    ['a', 'half a sentence', 'b']
  );
});

test('a late moment from speech is told once', () => {
  const told = new Set();
  const at = (Time, Spoken) => ({ ...moment(Time), Spoken });
  const all = [at(50, true), at(100), at(200)];
  const times = (list) => list.map((m) => m.Time);
  assert.deepEqual(times(L.untold(all, 100, told)), [50, 200]);
  assert.deepEqual(times(L.untold(all, 200, told)), []);
  // Found a little elsewhere by a second reading, it is the same one.
  assert.deepEqual(times(L.untold([at(52, true)], 200, told)), []);
});

test('the peak of a clip is its strongest moment', () => {
  const all = [moment(100, 4), moment(150, 8), { ...moment(400, 3), Spoken: true }];
  assert.equal(L.peakOf(all, 80, 170), 152.5);
  assert.equal(L.peakOf(all, 390, 420), 400);
  assert.equal(L.peakOf(all, 200, 300), null);
  assert.deepEqual(L.due([{ ...moment(1, 9), Spoken: true }], [], new Set()), []);
});

test('a win that was shouted about and cheered in chat is hype', () => {
  // As it was said and written on a real stream.
  const lines = [
    { Start: 303.2, End: 303.7, Text: 'Oh my gosh' },
    { Start: 304.7, End: 305.5, Text: "there's no way, bro." },
    { Start: 310.2, End: 319.5, Text: "Let's go!" },
    { Start: 319.5, End: 322.1, Text: "That's another win with the one ring." },
  ];
  const chat = [
    { Who: 'a', Text: 'wwwwww' },
    { Who: 'b', Text: 'WWWWWW' },
  ];
  const [moment] = S.spokenMoments(lines, []);
  const sense = S.senseOf(moment, lines, chat);
  assert.equal(sense.Kind, 'hype');
  assert.match(sense.Why, /let.s go.*chat wrote W/);
  // What is in the clip counts, also a little later after the first sign.
  assert.match(S.senseOf(moment, lines, []).Why, /another win/);
  // Naming the win outweighs the surprise about it, also without chat.
  const later = S.senseOf({ Time: 310, Sounds: [] }, lines, []);
  assert.equal(later.Kind, 'hype');
  assert.match(later.Why, /another win/);
  // A web address is not a cheer.
  assert.equal(
    S.senseOf(
      { Time: 0, Sounds: [] },
      [],
      [
        { Who: 'a', Text: 'www.twitch.tv' },
        { Who: 'b', Text: 'www.twitch.tv' },
      ]
    ),
    undefined
  );
});
