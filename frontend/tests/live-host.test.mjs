// The live recording in the page and the agent's tools, against a pretend host.
import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';

const later = () => {
  let done;
  let fail;
  const promise = new Promise((a, b) => ([done, fail] = [a, b]));
  return { promise, done, fail };
};
/** What the pretend host holds, and what it was asked. */
const host = { run: 0, recording: null, moments: [], asked: [], answers: {} };
const record = (Run, change = {}) => ({
  Run,
  Site: 'twitch',
  Id: 'somebody',
  Title: 'A stream',
  From: 0,
  To: 45,
  Bytes: 1,
  Limit: 2,
  Chat: true,
  Clips: [],
  Away: false,
  Ended: 'Stopped.',
  ...change,
});
const usual = {
  live_start: () => (host.recording = record((host.run += 1))),
  live_state: () => host.recording,
  live_moments: () => host.moments,
  live_graph: () => ({ From: 0, Levels: [] }),
  live_chat: () => ({ Count: 0, Messages: [] }),
  live_words: () => ({ Language: 'en', Lines: [] }),
  live_listen: () => ({ StandsOut: true }),
  live_clip: ({ recording, start, end, name }) => {
    if (recording !== host.recording.Run) throw Error('Another recording was started since.');
    return { Path: '/' + name, Name: name, Start: start, End: end, Lively: true, Captions: 0 };
  },
};
globalThis.isTauri = true;
globalThis.window = {
  __TAURI_INTERNALS__: {
    invoke: async (cmd, args) => {
      host.asked.push([cmd, args]);
      return structuredClone(await (host.answers[cmd] ?? usual[cmd])(args));
    },
  },
};
const live = await import('../src/sections/live/live.ts');
const { performLive } = await import('../src/sections/agent/agent-live.ts');
const asked = (cmd) => host.asked.filter(([c]) => c === cmd).map(([, args]) => args);
const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms));
async function until(ready) {
  for (let n = 0; n < 200 && !ready(); n += 1) await settle(10);
  assert.ok(ready());
}
/** A new recording, seen by the page. */
async function begin(change = {}, answers = {}) {
  // Another recording only starts when the one before has stopped.
  if (live.running(live.read().recording)) {
    host.recording.Ended = 'Stopped.';
    for (let n = 0; n < 400 && live.running(live.read().recording); n += 1) await settle(10);
  }
  host.answers = answers;
  host.moments = [];
  await live.start();
  Object.assign(host.recording, change);
  host.asked = [];
}
const tool = (name, args = {}) => performLive(name, args, async () => true);
const strong = (Time) => ({
  Time,
  Start: Time - 5,
  End: Time + 5,
  Score: 9,
  Chat: 0,
  Usual: 0,
  Louder: 9,
  Sounds: ['laughter'],
});

test('a clip that waits belongs to the recording it was asked of', async () => {
  live.wish({ speech: 'model', save: false, lively: true });
  const words = later();
  await begin({}, { live_words: () => words.promise });
  const first = host.recording.Run;
  const saving = live.saveClip(10, 20, 'early');
  const agents = tool('save_live_clip', { start: 20, end: 30, name: 'agent' });
  await until(() => asked('live_words').length === 2);
  await begin();
  words.done({ Language: 'en', Lines: [] });
  await assert.rejects(saving, /Another recording/);
  await assert.rejects(agents, /Another recording/);
  assert.deepEqual(
    asked('live_clip').map((a) => a.recording),
    [first, first]
  );
  assert.deepEqual(live.read().recording.Clips, []);
});

test('a clip that arrives late is not listed with the next recording', async () => {
  live.wish({ speech: '' });
  const cut = later();
  await begin({}, { live_clip: () => cut.promise });
  const saving = live.saveClip(10, 20, 'late');
  await until(() => asked('live_clip').length === 1);
  await begin();
  cut.done({ Path: '/late.mp4', Name: 'late', Start: 10, End: 20 });
  await saving;
  assert.deepEqual(live.read().recording.Clips, []);
});

test('automatic saves that wait are dropped with their recording', async () => {
  live.wish({ speech: '', save: true });
  const cut = later();
  await begin({ To: 300, Ended: null }, { live_clip: () => cut.promise });
  host.moments = [strong(100), strong(200)];
  await until(() => asked('live_clip').length === 1);
  await begin();
  live.wish({ save: false });
  cut.done({ Path: '/a.mp4', Name: 'a', Start: 95, End: 105 });
  await settle(100);
  assert.equal(asked('live_clip').length, 0);
});

test('an ended recording is not finished while its words are still written down', async () => {
  live.wish({ speech: 'model' });
  const words = later();
  await begin({}, { live_words: () => words.promise });
  let answer;
  const waiting = tool('wait_for_live_moments').then((a) => (answer = a));
  await settle(100);
  assert.equal(answer, undefined);
  words.done({ Language: 'en', Lines: [{ Start: 32, End: 34, Text: 'Story time.' }] });
  await waiting;
  assert.deepEqual(
    answer.moments.map((m) => [m.time, m.found_by]),
    [[32, 'speech']]
  );
  assert.equal(answer.still_checking, undefined);
});

test('a recording with nothing left to check ends at once, or when the model fails', async () => {
  for (const [speech, live_words] of [
    ['', undefined],
    ['model', () => Promise.reject(Error('no model'))],
    ['model', undefined],
  ]) {
    live.wish({ speech });
    await begin({}, live_words ? { live_words } : {});
    const answer = await tool('wait_for_live_moments');
    assert.deepEqual(
      [answer.recording, answer.still_checking, answer.moments],
      [false, undefined, []]
    );
  }
});

test('a minute the model fails on is tried again, but not for ever', async () => {
  live.wish({ speech: 'model' });
  let tries = 0;
  const story = { Language: 'en', Lines: [{ Start: 32, End: 34, Text: 'Story time.' }] };
  await begin({}, { live_words: () => ((tries += 1) < 2 ? Promise.reject(Error('busy')) : story) });
  const answer = await tool('wait_for_live_moments');
  assert.deepEqual(
    answer.moments.map((m) => m.time),
    [32]
  );
  await begin({}, { live_words: () => Promise.reject(Error('no model')) });
  const none = await tool('wait_for_live_moments');
  assert.deepEqual([none.still_checking, none.moments], [undefined, []]);
  assert.equal(asked('live_words').length, 3);
});

test('waiting and studying together keep to forty seconds', async (t) => {
  live.wish({ speech: 'model' });
  const stuck = () => new Promise(() => {});
  await begin({}, { live_words: stuck, live_chat: stuck });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const spend = async (args) => {
    const from = Date.now();
    let answer;
    void tool('wait_for_live_moments', args).then((a) => (answer = a));
    while (!answer && Date.now() - from < 60_000) {
      await new Promise(setImmediate);
      t.mock.timers.tick(250);
    }
    return [answer, Date.now() - from];
  };
  const [empty, took] = await spend({});
  assert.ok(empty.still_checking && !empty.recording && took <= 41_000, `${took}`);
  // A moment found at the very end gets no extra time to be studied.
  host.answers.live_moments = () => (Date.now() > at + 39_000 ? [strong(20)] : []);
  const at = Date.now();
  const [late, spent] = await spend({});
  assert.deepEqual([late.moments.length, spent <= 41_000], [1, true], `${spent}`);
});

test('ranges end where the recording does, before a start is chosen', async () => {
  live.wish({ speech: '' });
  await begin(
    {},
    {
      live_listen: ({ end }) => ({
        Levels: [],
        Loudest: 0,
        Hits: [],
        Quiet: [],
        Beat: null,
        Sounds: [],
        CutStart: 0,
        CutEnd: 0,
        Louder: 0,
        StandsOut: false,
        Picture: '',
        End: end,
      }),
      live_look: ({ end }) => ({ Picture: '', End: end }),
    }
  );
  for (const name of ['listen_to_live', 'look_at_live']) {
    assert.equal((await tool(name, { end: 100 })).checked_to, 45);
  }
  assert.deepEqual(
    [asked('live_listen')[0], asked('live_look')[0].start],
    [{ start: 15, end: 45 }, 15]
  );
  assert.equal((await tool('read_live_chat', { start: 10, end: 100 })).checked_to, 45);
  assert.deepEqual(asked('live_chat')[0], { start: 10, end: 45 });
});

test('an agent hears how many captions a clip got', async () => {
  live.wish({ speech: '' });
  await begin({}, { live_clip: (args) => ({ ...usual.live_clip(args), Captions: 3 }) });
  const reply = await tool('save_live_clip', { start: 1, end: 9, name: 'x' });
  assert.equal(reply.captions, 3);
});

test('asking again for speech goes on with the same work while the recording grows', async (t) => {
  live.wish({ speech: 'model' });
  const words = later();
  await begin({ Ended: null }, { live_words: () => words.promise });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = tool('read_live_speech', { start: 0, end: 240 });
  let answer;
  void first.then((a) => (answer = a));
  for (let n = 0; n < 200 && !answer; n += 1) {
    await new Promise(setImmediate);
    t.mock.timers.tick(250);
  }
  assert.ok(answer.still_writing);
  assert.deepEqual([answer.start, answer.end], [0, 45]);
  host.recording.To = 120;
  const jobs = () => asked('live_words').filter((a) => a.start === 0 && a.end >= 45).length;
  const before = jobs();
  const again = tool('read_live_speech', { start: answer.start, end: answer.end });
  words.done({ Language: 'en', Lines: [] });
  assert.equal((await again).checked_to, 45);
  assert.equal(jobs(), before);
  // Or the page follows it for ever.
  host.recording.Ended = 'Stopped.';
});
