import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const M = await import('../src/sections/pro/pro-timeline-math.ts');
const { TICKS } = await import('../src/sections/pro/engine-types.ts');

const rate = { num: 30, den: 1 };
const frame = TICKS / 30;
const s = (n) => n * TICKS;
const clip = (id, start, duration, more = {}) => ({
  clip: id,
  start: s(start),
  duration: s(duration),
  sourceIn: 0,
  speed: 1,
  reverse: false,
  link: null,
  effects: [],
  ...more,
});
const track = (id, ...items) => ({ id, items, transitions: [], locked: false });
const sequence = {
  video: [track(2, clip(10, 0, 4, { link: 1 }), clip(12, 4, 2), clip(13, 8, 2)), track(3)],
  audio: [track(5, clip(11, 0, 4, { link: 1 })), track(6)],
  markers: [],
};
const rows = M.rowsOf(sequence.video, sequence.audio, 0);
const row = (kind, index) => rows.find((r) => r.kind === kind && r.index === index);
const middle = (kind, index) => row(kind, index).top + 5;
const none = { points: [], reach: 0, frame };

test('video is above audio with V1 and A1 nearest the middle', () => {
  assert.deepEqual(
    M.rowsOf(sequence.video, sequence.audio, 1).map((r) => r.kind + r.index),
    ['caption0', 'new2', 'video1', 'video0', 'audio0', 'audio1', 'new2']
  );
  assert.equal(M.rowAt(rows, middle('audio', 0)).track.id, 5);
});
test('timecode, visible clips, gaps and cuts', () => {
  assert.equal(M.timecode(s(3661) + 2 * frame, rate), '01:01:01:02');
  assert.ok(M.toPx(M.rulerStep(100, rate), 100) >= 90);
  const items = sequence.video[0].items;
  assert.deepEqual(
    M.inView(items, s(4), s(8)).map((i) => i.clip),
    [12]
  );
  assert.equal(M.inGap(items, s(7)), true);
  assert.equal(M.inGap(items, s(11)), false);
  assert.equal(M.cutAt(items, items[1], 'in').left.clip, 10);
  assert.equal(M.cutAt(items, items[2], 'in'), undefined);
  assert.deepEqual(M.forwardFrom(sequence, s(5)), [12, 13]);
  assert.deepEqual(M.withPartners(sequence, [10]), [10, 11]);
  assert.deepEqual(M.inRect(rows, s(1), s(5), row('video', 0).top, middle('video', 0)), [10, 12]);
});
test('snapping prefers a point and otherwise lands on a frame', () => {
  assert.deepEqual(M.snapDelta(s(0.95), [0], [s(1)], s(0.1), frame), { delta: s(1), snap: s(1) });
  assert.deepEqual(M.snapDelta(frame * 2.4, [0], [], 0, frame), { delta: frame * 2 });
});
const move = (delta, y, more = {}) =>
  M.moveResult(
    sequence,
    rows,
    { clips: [10], grabbed: { kind: 'video', index: 0 }, linked: true },
    { delta, y, copy: false, insert: false, ...more },
    none
  );
test('a move changes the grabbed kind of track and keeps the linked sound on its own', () => {
  const made = move(s(1), middle('video', 1));
  assert.equal(made.call.command, 'timeline.move');
  assert.deepEqual(made.call.input.moves, [{ clip: 10, track: 3, time: s(1) }]);
  assert.equal(made.ghosts.length, 2);
  assert.equal(move(0, 0).call.input.moves[0].track, 'new');
  assert.equal(move(0, middle('video', 0)).call, undefined);
  // Nothing goes before the start.
  assert.equal(move(s(-3), middle('video', 0)).call, undefined);
});
const drag = (tool, edge, more = {}) => ({
  tool,
  edge,
  clip: clip(12, 4, 2, more),
  row: row('video', 0),
  linked: true,
});
const call = (d, delta) => M.edgeResult(d, delta, rate, none).call;
test('edges become trim, ripple, rate stretch, slip and slide', () => {
  assert.deepEqual(call(drag('trim', 'in'), s(1)), {
    command: 'timeline.trim',
    input: { clip: 12, edge: 'in', delta: s(1), linked: true, mode: 'regular' },
  });
  assert.equal(call(drag('ripple', 'out'), s(-9)).input.delta, frame - s(2));
  assert.equal(call(drag('ripple', 'out'), s(1)).input.mode, 'ripple');
  assert.equal(call(drag('rate', 'out'), s(2)).command, 'timeline.rateStretch');
  assert.equal(call(drag('slip', 'in', { speed: 2 }), s(1)).input.delta, -s(2));
  assert.equal(call(drag('slip', 'in', { reverse: true }), s(1)).input.delta, s(1));
  assert.equal(call(drag('slide', 'in'), s(-9)).input.delta, s(-4));
  assert.equal(call(drag('trim', 'out'), 1), undefined);
  const items = sequence.video[0].items;
  assert.deepEqual(
    M.rollResult(drag('roll', 'in'), M.cutAt(items, items[1], 'in'), s(1), rate, none).call,
    { command: 'timeline.roll', input: { left: 10, right: 12, delta: s(1) } }
  );
});
test('transitions, razor and drops', () => {
  const t = { id: 15, start: s(3), duration: s(2) };
  const input = (part, delta) =>
    M.transitionResult(t, part, row('video', 0), delta, frame).call.input;
  assert.deepEqual(input('body', s(1)), { transition: 15, start: s(4), duration: s(2) });
  assert.deepEqual(input('in', s(1)), { transition: 15, start: s(4), duration: s(1) });
  assert.deepEqual(input('out', s(1)), { transition: 15, start: s(3), duration: s(3) });
  assert.deepEqual(M.razorCall(s(1), 10, true).input, { time: s(1) });
  assert.deepEqual(M.dropCall({ type: 'item', item: 1 }, row('video', 1), s(2), true), {
    command: 'timeline.place',
    input: { item: 1, track: 3, time: s(2), insert: true },
  });
  assert.equal(M.dropCall({ type: 'item', item: 1 }, rows[0], 0, false).input.track, 'new');
  const part = { sourceIn: s(3), duration: s(2), video: false, audio: true };
  assert.deepEqual(
    M.dropCall({ type: 'item', item: 1, part }, row('audio', 1), s(2), false).input,
    { item: 1, ...part, track: row('audio', 1).track.id, time: s(2), insert: false }
  );
  const several = M.dropCall({ type: 'item', item: 1, files: [1, 4] }, row('video', 1), 0, false);
  assert.deepEqual(several.input.items, [1, 4]);
  const title = (at) => M.dropCall({ type: 'template', id: 't' }, at, s(2), false);
  assert.deepEqual(title(row('video', 1)).input, { template: 't', time: s(2), track: 1 });
  assert.equal(title(row('audio', 1)), undefined);
  // A bin has no file of its own.
  assert.equal(M.dropCall({ type: 'item', item: undefined }, row('video', 1), 0, false), undefined);
  const effect = (kind) =>
    M.dropCall({ type: 'effect', id: 'x', kind, clip: clip(10, 0, 4) }, undefined, s(3), false);
  assert.equal(effect('Video').command, 'effects.apply');
  assert.deepEqual(effect('VideoTransition'), {
    command: 'sequence.applyVideoTransition',
    input: { clip: 10, effect: 'x', edge: 'out' },
  });
});
test('the sound graph follows the source start, speed and reverse', () => {
  const graph = { perSecond: 1, peaks: Uint8Array.from([0, 51, 102, 153, 204, 255]) };
  const of = (more) =>
    M.columnsOf(
      graph,
      { sourceIn: s(1), duration: s(2), speed: 1, reverse: false, ...more },
      0,
      2,
      1
    );
  assert.deepEqual(of({}), [0.2, 0.4]);
  assert.deepEqual(of({ speed: 2 }), [0.4, 0.8]);
  assert.deepEqual(of({ reverse: true }), [0.4, 0.2]);
});

const L = await import('../src/sections/pro/pro-timeline-layout.ts');

test('tracks can be taller and audio tracks can show automation', () => {
  const made = M.rowsOf(sequence.video, sequence.audio, 0, { 2: 100 }, new Set([5]));
  assert.equal(made.find((r) => r.track?.id === 2).height, 100);
  const lane = made.find((r) => r.kind === 'auto');
  assert.equal(lane.strip.id, 5);
  assert.equal(lane.track, undefined);
  assert.equal(made[made.indexOf(lane) - 1].track.id, 5);
  assert.equal(L.trackHeight(5), 24);
  assert.equal(L.trackHeight(999), 240);
});
test('line values and keyframe places', () => {
  assert.equal(L.valueAt(L.yOf(-6, L.VOLUME, 100), L.VOLUME, 100), -6);
  assert.equal(L.valueAt(-50, L.OPACITY, 100), 100);
  const clip = { source_in: s(10), duration: s(4), speed: 2 };
  const key = (time, value, interp = 'Linear') => ({ time, value: { Float: value }, interp });
  const points = L.pointsOf(clip, [key(s(14), -3), key(s(12), -9, 'Hold')], 80);
  assert.deepEqual(
    points.map((p) => [p.x, p.value]),
    [
      [20, -9],
      [40, -3],
    ]
  );
  assert.equal(
    L.lineOf(points, 0, 80, (v) => v),
    '0,-9 20,-9 40,-9 40,-3 80,-3'
  );
  assert.equal(
    L.lineOf([], 50, 80, (v) => v),
    '0,50 80,50'
  );
  assert.equal(L.segmentAt(points, 30).length, 2);
  assert.deepEqual(L.segmentAt(points, 5), [points[0]]);
  assert.deepEqual(L.segmentAt(points, 70), [points[1]]);
});
test('fades and zoom', () => {
  const one = { id: 1, from: null, to: 10, start: 0, duration: 15 * frame };
  const cross = { id: 2, from: 10, to: 12, start: s(4) - 5 * frame, duration: 10 * frame };
  const found = L.fadesOf([one, cross]);
  assert.equal(found.get(10).in, one);
  assert.equal(found.get(10).out, cross);
  assert.equal(found.get(12).in, cross);
  assert.equal(L.fadeLength(clip(10, 0, 4), 'out', cross), 5 * frame);
  assert.equal(L.fadeFrames(undefined, 8 * frame, frame), 8);
  assert.equal(L.fadeFrames(one, -5 * frame, frame), 10);
  assert.equal(L.fadeFrames(cross, 3 * frame, frame), 16);
  assert.equal(L.scrollFor(s(10), 100, 50), 400);
  assert.ok(L.wheelScale(10, -20, 1, 100) > 10);
  assert.equal(L.wheelScale(10, 5000, 8, 100), 8);
});
test('one redraw of 1,000 clips stays well inside a frame', () => {
  const tracks = (first) =>
    Array.from({ length: 4 }, (_, t) => ({
      ...track(first + t),
      items: Array.from({ length: 125 }, (__, n) => clip(first * 1000 + t * 200 + n, n * 2, 2)),
      transitions: Array.from({ length: 124 }, (__, n) => ({
        id: first * 1000 + n,
        from: first * 1000 + t * 200 + n,
        to: first * 1000 + t * 200 + n + 1,
        start: s(n * 2 + 2) - frame * 5,
        duration: frame * 10,
      })),
    }));
  const big = { video: tracks(1), audio: tracks(5), markers: [] };
  assert.equal(M.allItems(big).length, 1000);
  const redraw = () => {
    const made = M.rowsOf(big.video, big.audio, 0);
    const fades = L.fadesOf([...big.video, ...big.audio].flatMap((t) => t.transitions));
    let drawn = 0;
    // Everything in view, as at Zoom to fit.
    for (const r of made)
      for (const item of r.track ? M.inView(r.track.items, 0, s(250)) : []) {
        drawn += M.toPx(item.start, 4) >= 0 && M.toPx(item.duration, 4) > 0 ? 1 : 0;
        fades.get(item.clip);
        M.hasEffects(item);
      }
    M.snapPoints(big, s(1), new Set([1000]));
    return drawn;
  };
  assert.equal(redraw(), 1000);
  const times = Array.from({ length: 15 }, () => {
    const from = performance.now();
    redraw();
    return performance.now() - from;
  }).sort((a, b) => a - b);
  assert.ok(times[7] < 16, `${times[7].toFixed(1)} ms`);
  console.log(`1,000 clips: ${times[7].toFixed(2)} ms a redraw`);
});

const V = await import('../src/sections/pro/pro-timeline-view.ts');
const T = await import('../src/sections/pro/pro-timeline-thumbs.ts');
const W = await import('../src/sections/pro/pro-timeline-wave.ts');
const N = await import('../src/sections/pro/pro-timeline-lanes.ts');

test('saved display settings are read, and nonsense is replaced', () => {
  for (const bad of [null, 'broken', '5', 'null'])
    assert.deepEqual(V.parseView(bad).switches, V.DEFAULTS);
  const read = V.parseView('{"waveforms":false,"dynamic":"no","video":999,"audio":"tall"}');
  assert.equal(read.switches.waveforms, false);
  assert.equal(read.switches.dynamic, true);
  assert.equal(read.heights.video, 240);
  assert.equal(read.heights.audio, V.BASE);
});
test('track heights step, stop at the limits and come back after expanding', () => {
  const now = () => V.readView().heights;
  V.setOwnHeight(2, 'video', 90);
  V.setOwnHeight(5, 'audio', 70);
  V.stepHeight('video', 1);
  assert.equal(now().video, 60);
  assert.deepEqual(Object.keys(now().own), ['5']);
  assert.deepEqual(V.heightsFor(now(), [2], [5, 6]), { 2: 60, 5: 70, 6: 48 });
  V.allHeights(false);
  assert.deepEqual([now().video, now().audio, now().own], [24, 24, {}]);
  V.stepHeight('audio', -1);
  assert.equal(now().audio, 24);
  V.allHeights(false);
  assert.equal(now().video, 60);
  assert.equal(now().own[5].height, 70);
  V.allHeights(true);
  assert.equal(now().audio, 120);
});
test('switches flip and view requests reach only who listens', () => {
  const was = V.readView().switches.videoNames;
  V.flip('videoNames');
  assert.equal(V.readView().switches.videoNames, !was);
  const got = [];
  const stop = V.onMove((m) => got.push(m));
  V.sendMove('fit');
  stop();
  V.sendMove('zoomIn');
  assert.deepEqual(got, ['fit']);
});
test('pictures follow the source time, speed and reverse, only where seen', () => {
  const c = { sourceIn: s(10), duration: s(8), speed: 2, reverse: false };
  const look = { width: 800, tile: 100, from: 250, to: 420, scale: 100 };
  assert.deepEqual(
    T.thumbTiles(c, look).map((t) => [t.left, t.at]),
    [
      [200, 14],
      [300, 16],
      [400, 18],
    ]
  );
  const back = T.thumbTiles({ ...c, reverse: true }, { ...look, from: 0, to: 100 });
  assert.ok(back[0].at < 26 && back[0].at > 25.99);
  // No room for two: the head alone, and not at all once it has left the view.
  assert.equal(T.thumbTiles(c, { ...look, width: 150, from: 0, to: 150 }).length, 1);
  assert.equal(T.thumbTiles(c, { ...look, width: 150, from: 120, to: 150 }).length, 0);
  assert.deepEqual(T.thumbTiles(c, { ...look, tile: 0 }), []);
  assert.deepEqual(T.thumbTiles(c, { ...look, to: look.from }), []);
});
test('pictures wait for a still view, run few at a time and may be given up', async () => {
  let time = 0;
  let timer;
  const queue = T.pictureQueue({
    most: 2,
    keep: 2,
    still: 100,
    now: () => time,
    later: (fn) => (timer = fn),
  });
  const run = (at) => {
    time = at;
    const fn = timer;
    timer = undefined;
    fn?.();
  };
  const asked = [];
  const ends = {};
  const got = [];
  const load = (name) =>
    queue.load(
      name,
      () => {
        asked.push(name);
        return new Promise((done, fail) => (ends[name] = { done, fail }));
      },
      (url) => got.push(url)
    );
  queue.touch();
  load('a');
  load('b');
  load('c');
  const drop = load('d');
  run(50);
  assert.deepEqual(asked, []);
  run(100);
  assert.deepEqual(asked, ['a', 'b']);
  drop();
  ends.a.done('A');
  ends.b.fail(new Error('missing'));
  await new Promise((next) => setImmediate(next));
  run(101);
  assert.deepEqual(asked, ['a', 'b', 'c']);
  assert.deepEqual(got, ['A']);
  assert.equal(queue.get('a'), 'A');
  assert.equal(queue.get('b'), undefined);
});
test('waveform height: linear or in decibels, gain, and boost for quiet files only', () => {
  const look = { peak: 1, gainDb: 0, boostQuiet: false, dynamic: false };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);
  const quiet = 10 ** (-18 / 20);
  near(W.waveHeight(quiet, { ...look, peak: quiet }), quiet);
  near(W.waveHeight(quiet, { ...look, peak: quiet, dynamic: true }), 30 / 48);
  near(W.waveHeight(quiet, { ...look, peak: quiet, boostQuiet: true }), 10 ** (-6 / 20));
  near(W.waveHeight(quiet, { ...look, peak: quiet, gainDb: -6, dynamic: true }), 24 / 48);
  near(W.waveHeight(0.5, { ...look, boostQuiet: true }), 0.5);
  assert.equal(W.waveHeight(0, { ...look, peak: 0, boostQuiet: true, dynamic: true }), 0);
  assert.equal(W.waveHeight(1, { ...look, gainDb: 12 }), 1);
  near(W.loudest(new Uint8Array([3, 255, 9])), 1);
  assert.equal(W.loudest(new Uint8Array()), 0);
});

const effects = [
  {
    id: 'reverb',
    name: 'Reverb',
    paramInfo: [
      { id: 'mix', label: 'Mix', type: 'float', animatable: true, min: 0, max: 1 },
      { id: 'room', label: 'Room', type: 'choice', animatable: true },
      { id: 'seed', label: 'Seed', type: 'float', animatable: false, min: 0, max: 9 },
    ],
  },
];
const strip = {
  volumeDb: -3,
  pan: 25,
  muted: true,
  inserts: [
    { slot: 0, effect: 'reverb', params: { mix: 0.4 } },
    { slot: 1, effect: 'unknown', params: {} },
  ],
  sends: [{ send: 0, levelDb: -12 }],
  lanes: {},
};
test('every send and animatable number is offered before it has a keyframe', () => {
  assert.deepEqual(N.laneOptions(strip, effects), [
    ['volume', 'Volume'],
    ['pan', 'Panner'],
    ['mute', 'Mute'],
    ['send.0.level', 'Send 1 Level'],
    ['fx.0.mix', 'Reverb: Mix'],
  ]);
  assert.equal(N.laneOptions(undefined, effects).length, 3);
  const kept = { ...strip, lanes: { 'pan51.x': [[0, 1]] } };
  assert.deepEqual(N.laneOptions(kept, effects).at(-1), ['pan51.x', 'pan51.x']);
  assert.deepEqual(
    ['volume', 'pan', 'mute', 'send.0.level', 'fx.0.mix', 'send.9.level', 'fx.7.mix'].map((lane) =>
      N.stillValue(lane, strip, effects)
    ),
    [-3, 25, 1, -12, 0.4, 0, 0]
  );
});
test('lane ranges, the fader scale and rounding', () => {
  const range = (lane) => N.laneRange(lane, strip, effects);
  assert.equal(range('volume').fader, true);
  assert.equal(range('send.0.level').fader, true);
  assert.deepEqual(range('fx.0.mix'), { min: 0, max: 1 });
  assert.deepEqual(range('fx.9.mix'), { min: 0, max: 1 });
  assert.equal(N.positionOf(0, N.FADER), 0.76);
  assert.equal(N.positionOf(-500, N.FADER), 0);
  assert.equal(N.positionOf(99, N.FADER), 1);
  for (const level of [-60, -6, 0, 9])
    assert.equal(N.laneValue(N.laneY(level, N.FADER, 100), N.FADER, 100), level);
  assert.equal(N.laneValue(1000, N.FADER, 100), -96);
  const mix = range('fx.0.mix');
  assert.equal(N.laneValue(N.laneY(0.333, mix, 1000), mix, 1000), 0.333);
  assert.equal(N.laneValue(10, range('mute'), 100), 1);
  assert.equal(N.nudged(0.5, 1, mix), 0.51);
  assert.equal(N.nudged(15, 1, N.FADER), 15);
});
test('lane lines: flat without keyframes, stepped for mute, curved on the fader', () => {
  assert.deepEqual(N.laneLine([], 2, { min: 0, max: 4 }, 0, 10), [
    [0, 2],
    [10, 2],
  ]);
  const two = [
    { time: 2, value: 0 },
    { time: 6, value: 1 },
  ];
  assert.deepEqual(N.laneLine(two, 0, { min: 0, max: 1, hold: true }, 0, 10), [
    [0, 0],
    [2, 0],
    [6, 0],
    [6, 1],
    [10, 1],
  ]);
  const fader = N.laneLine(two, 0, N.FADER, 0, 4);
  assert.equal(fader.length, 19);
  assert.deepEqual(fader.at(-1), [6, 1]);
});

test('the lanes follow the playhead the way the user chose', () => {
  assert.equal(M.followScroll('noScroll', 900, 0, 500), undefined);
  assert.equal(M.followScroll('pageScroll', 400, 0, 500), undefined);
  assert.equal(M.followScroll('pageScroll', 501, 0, 500), 501);
  assert.equal(M.followScroll('pageScroll', 10, 300, 500), 10);
  assert.equal(M.followScroll('smoothScroll', 900, 0, 500), 650);
  assert.equal(M.followScroll('smoothScroll', 100, 0, 500), 0);
});
test('at a cut the selection tool rolls, beside it it ripples', () => {
  assert.equal(M.edgeTool(-2, true), 'roll');
  assert.equal(M.edgeTool(5, true), 'ripple');
  assert.equal(M.edgeTool(0, false), 'ripple');
});

test('the timeline opens where picture and sound meet', async () => {
  const { firstScroll } = await import('../src/sections/pro/pro-timeline-layout.ts');
  const row = (kind, n) => ({ kind, top: n * 50, height: 50 });
  const many = ['video', 'video', 'video', 'audio', 'audio', 'audio', 'new'].map(row);
  assert.equal(firstScroll(many, 1000), 0);
  assert.equal(firstScroll(many, 200), 50);
  assert.equal(firstScroll(many, 100), 100);
  // Never past the last row.
  assert.equal(firstScroll(many, 340), 0);
  assert.equal(firstScroll([row('video', 0)], 20), 0);
  assert.equal(firstScroll([], 100), 0);
});
test('only a video without a file shows its cover', async () => {
  const { coversOf } = await import('../src/sections/pro/pro-covers.ts');
  const covers = coversOf([
    { item: 1, video: 'aqz-KE-bpKQ', linked: false },
    { item: 2, video: 'aqz-KE-bpKQ', linked: true },
    { item: 3, video: '../../evil', linked: false },
  ]);
  assert.deepEqual([...covers.keys()], [1]);
  assert.match(covers.get(1), /^https:\/\/i\.ytimg\.com\/vi\/aqz-KE-bpKQ\//);
});
test('another file behind an item is told apart, even with the same length', async () => {
  const { stampsOf } = await import('../src/sections/pro/pro-covers.ts');
  const file = (path, fingerprint, status = 'online') =>
    stampsOf([{ item: 1, path, status, identity: { fingerprint, size: 9 } }]).get(1);
  const first = file('/a.mp4', 'x');
  assert.equal(file('/a.mp4', 'x'), first);
  for (const other of [file('/b.mp4', 'x'), file('/a.mp4', 'y'), file('/a.mp4', 'x', 'offline')])
    assert.notEqual(other, first);
  assert.ok(stampsOf([{ item: 2, path: null, status: 'offline', identity: null }]).get(2));
});
test('a picture of something else goes at once, one of an older edit stays a moment', async () => {
  const { isOther, sequencesOf } = await import('../src/sections/pro/pro-covers.ts');
  assert.equal(isOther(undefined, '0:a'), false);
  assert.equal(isOther('0:a', '0:a'), false);
  // Also for a subclip, whose own file is not known: any changed file counts.
  assert.equal(isOther('0:', '1:'), true);
  assert.equal(isOther('edit 3', 'edit 4'), false);
  const bin = { item: 9, type: 'Bin', children: [{ item: 4, type: 'Sequence' }] };
  assert.deepEqual(
    sequencesOf([{ item: 1, type: 'Sequence' }, bin, { item: 2, type: 'Movie' }]),
    [1, 4]
  );
});
