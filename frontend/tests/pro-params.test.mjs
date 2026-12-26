import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const V = await import('../src/sections/pro/pro-values.ts');
const T = 254_016_000_000;

test('engine values become what commands accept', () => {
  assert.equal(V.input({ Float: 2.5 }), 2.5);
  assert.deepEqual(V.input({ Vec2: { x: 960, y: 540 } }), [960, 540]);
  assert.deepEqual(V.input({ Vec2: [1, 2] }), [1, 2]);
  assert.equal(V.input({ Color: [1, 0.5, 0, 1] }), '#ff8000');
  assert.equal(V.input({ Color: [0, 0, 0, 0.5] }), '#00000080');
  assert.equal(V.input({ Bool: false }), false);
  assert.equal(V.input({ Choice: 3 }), 3);
  assert.equal(V.input({ Text: 'a' }), 'a');
  assert.deepEqual(V.input({ Curve: [[0, 0]] }), [[0, 0]]);
  assert.equal(V.input(undefined), undefined);
});
test('unreadable or missing numbers fall back', () => {
  assert.deepEqual(V.point({ Vec2: { x: null, y: null } }), [null, null]);
  assert.deepEqual(V.point(undefined), [null, null]);
  assert.equal(V.number({ Float: 4 }), 4);
  assert.equal(V.number(undefined, 7), 7);
  assert.equal(V.hex([2, -1, 0.5, 1]), '#ff0080');
});
test('plain strip settings get their kind back', () => {
  assert.deepEqual(V.tagged('float', 3), { Float: 3 });
  assert.deepEqual(V.tagged('choice', 2), { Choice: 2 });
  assert.deepEqual(V.tagged('bool', 1), { Bool: true });
  assert.deepEqual(V.tagged('bool', false), { Bool: false });
  assert.equal(V.tagged('float', null), undefined);
});
test('keyframes are found around the playhead', () => {
  const keys = [{ time: 10 }, { time: 20 }, { time: 30 }];
  assert.equal(V.keyAt(keys, 20).time, 20);
  assert.equal(V.keyAt(keys, 21), undefined);
  assert.equal(V.previousKey(keys, 20).time, 10);
  assert.equal(V.nextKey(keys, 20).time, 30);
  assert.equal(V.previousKey(keys, 10), undefined);
  assert.equal(V.nextKey(undefined, 0), undefined);
});
test('file time maps onto the clip and back, also at speed and in reverse', () => {
  const clip = { source_in: 2 * T, duration: 4 * T, speed: 2 };
  assert.equal(V.fraction(clip, 6 * T), 0.5);
  assert.equal(V.mediaAt(clip, 0.5), 6 * T);
  const back = { ...clip, reverse: true };
  assert.equal(V.fraction(back, 4 * T), 0.75);
  assert.equal(V.mediaAt(back, 0.75), 4 * T);
  // Dragged keyframes land on whole frames.
  const frame = T / 25;
  assert.equal(V.mediaAt(clip, 0.004, frame), 2 * T + frame);
});
test('sliders get a usable range and step', () => {
  const info = (more) => ({ type: 'float', default: { Float: 100 }, ...more });
  assert.deepEqual(V.range(info({ min: 0, max: 100 }), 50), { min: 0, max: 100, step: 1 });
  assert.deepEqual(V.range(info({ min: 0, max: 10000 }), 100), { min: 0, max: 400, step: 1 });
  assert.equal(V.range(info({ min: 0, max: 10000 }), 900).max, 900);
  assert.equal(V.range(info({ min: -287.5, max: 15, unit: 'dB' }), 0).min, -60);
  assert.equal(V.range(info({ min: -5, max: 5 }), 0).step, 0.01);
});
test('labels read well', () => {
  assert.equal(V.db(-3), '-3.0 dB');
  assert.equal(V.db(2.25), '+2.3 dB');
  assert.equal(V.db(-96), '−∞ dB');
  assert.equal(V.words('autoBezier'), 'Auto bezier');
});
test('a drag sends one request at a time and ends with the last value', async () => {
  const send = V.latest();
  const sent = [];
  let busy = 0;
  const job = (value) => async (begin) => {
    assert.equal(busy++, 0);
    await new Promise((done) => setTimeout(done, 5));
    sent.push([value, begin]);
    busy--;
  };
  send(job(1), true);
  send(job(2));
  send(job(3));
  await send(job(4));
  assert.deepEqual(sent, [
    [1, true],
    [4, false],
  ]);
  // The mark of a new press is kept when its first value is overtaken.
  sent.length = 0;
  send(job(5));
  send(job(6), true);
  await send(job(7));
  assert.deepEqual(sent, [
    [5, false],
    [7, true],
  ]);
});
test('a refused request does not stop the queue', async () => {
  const send = V.latest();
  await send(() => Promise.reject(new Error('no')));
  let ran = false;
  await send(async () => {
    ran = true;
  });
  assert.ok(ran);
});
test('the selection brings its linked sound along, picture first', () => {
  const sequence = {
    selection: [2],
    video: [{ items: [{ clip: 1, link: 9 }] }],
    audio: [
      {
        items: [
          { clip: 2, link: 9 },
          { clip: 3, link: null },
        ],
      },
    ],
  };
  assert.deepEqual(
    V.chosen(sequence).map((c) => [c.clip, c.video]),
    [
      [1, true],
      [2, false],
    ]
  );
  assert.deepEqual(V.chosen({ ...sequence, selection: [] }), []);
  assert.deepEqual(V.chosen(undefined), []);
});

test('a new press never swallows the last value of the one before', async () => {
  const send = V.latest();
  const got = [];
  const slow = (value) => async (begin) => {
    got.push([value, begin]);
    await new Promise((next) => setTimeout(next, 5));
  };
  send(slow(10), true);
  send(slow(15));
  send(slow(20));
  send(slow(30), true);
  await send(slow(40));
  assert.deepEqual(got, [
    [10, true],
    [20, false],
    [40, true],
  ]);
});
