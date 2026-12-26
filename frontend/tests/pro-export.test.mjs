import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const S = await import('../src/sections/pro/pro-export-settings.ts');
const Q = await import('../src/sections/pro/pro-export-queue.ts');

/** As `export.presets.get` gives the YouTube 1080p preset, cut to what matters here. */
const preset = {
  name: 'YouTube 1080p Full HD',
  category: 'Web & Social',
  description: 'H.264',
  format: 'h264',
  extension: 'mp4',
  builtin: true,
  favorite: false,
  settings: {
    frameSize: [1920, 1080],
    frameRate: null,
    scale: 1,
    scaling: 'scaleToFit',
    multiplexer: 'mp4',
    bitrateMode: 'vbr1Pass',
    bitrateKbps: 16000,
    maxBitrateKbps: 20000,
    h264Profile: 'high',
    hardwareEncoding: 'off',
    burnCaptions: false,
    includeAudio: true,
    audio: { codec: 'aac', bitrate_kbps: 320, sample_rate: 48000, channels: 2, bits: 16 },
    effects: { loudness: { enabled: false, target_lufs: -23 }, name_overlay: { enabled: false } },
    metadata: { title: '' },
  },
};
const sequence = { width: 1920, height: 1080 };
const entire = { mode: 'entire', start: 0, end: 0 };
const sent = (edits, range = entire) => S.params(preset, edits, sequence, range);
const ctx = (edits) => S.context(preset, edits, sequence);
const shown = (edits, group) => S.visible(ctx(edits), group).map((f) => f.path);

test('an untouched preset sends its name and the burnt captions, nothing else', () => {
  assert.deepEqual(sent({}), {
    preset: preset.name,
    settings: { burnCaptions: true },
    range: 'entire',
  });
});

test('only changes are sent, and a change back is none', () => {
  let edits = S.change(preset, {}, 'audio.channels', 1);
  edits = S.change(preset, edits, 'bitrateKbps', 8000);
  edits = S.change(preset, edits, 'burnCaptions', false);
  // Captions switched off are said so.
  assert.deepEqual(sent(edits).settings, {
    audio: { channels: 1 },
    bitrateKbps: 8000,
    burnCaptions: false,
  });
  edits = S.change(preset, edits, 'audio.channels', 2);
  edits = S.change(preset, edits, 'bitrateKbps', 16000);
  edits = S.change(preset, edits, 'burnCaptions', true);
  assert.deepEqual(edits, {});
});

test('each format shows its own settings', () => {
  assert.ok(shown({}, 'video').includes('h264Profile'));
  assert.ok(shown({}, 'video').includes('bitrateKbps'));
  assert.ok(!shown({}, 'video').includes('proresProfile'));
  assert.ok(!shown({}, 'video').includes('alpha'));
  const prores = { format: 'prores' };
  assert.ok(shown(prores, 'video').includes('proresProfile'));
  assert.ok(!shown(prores, 'video').includes('bitrateKbps'));
  assert.ok(shown({ ...prores, proresProfile: '4444' }, 'video').includes('alpha'));
  assert.deepEqual(shown({ format: 'wav' }, 'video'), []);
  assert.deepEqual(shown({ format: 'wav' }, 'effects'), []);
  assert.deepEqual(shown({ format: 'png' }, 'sound'), []);
  assert.ok(shown({ format: 'wav' }, 'sound').includes('audio.bits'));
  assert.ok(!shown({}, 'sound').includes('audio.bits'), 'AAC has no bit depth');
});

test('the sound codec is the one the file really gets', () => {
  assert.equal(S.codec(ctx({ 'audio.codec': 'pcm' })), 'aac', 'MP4 takes no PCM');
  assert.equal(S.codec(ctx({ format: 'prores', 'audio.codec': 'auto' })), 'pcm');
  assert.equal(S.codec(ctx({ format: 'mp3' })), 'mp3');
  assert.equal(S.codec(ctx({ multiplexer: 'mkv', 'audio.codec': 'auto' })), 'aac');
});

test('a change left behind by another format is not sent', () => {
  const edits = { format: 'wav', h264Profile: 'main', 'audio.bits': 24, 'metadata.title': 'A' };
  assert.deepEqual(sent(edits), {
    preset: preset.name,
    format: 'wav',
    settings: { audio: { bits: 24 } },
    range: 'entire',
  });
  // A value the format does not offer goes too.
  assert.equal(sent({ format: 'hevc', bitrateMode: 'vbr2Pass' }).settings.bitrateMode, undefined);
});

test('a preset of the user’s own is taken as it was saved', () => {
  const own = { ...preset, name: 'Mine', builtin: false };
  assert.deepEqual(S.params(own, {}, sequence, entire), { preset: 'Mine', range: 'entire' });
  assert.equal(S.context(own, {}, sequence).settings.burnCaptions, false);
});

test('a loudness switched on aims at video sites unless another target is chosen', () => {
  const on = S.change(preset, {}, 'effects.loudness.enabled', true);
  assert.equal(sent(on).settings.effects.loudness.target_lufs, -14);
  const own = S.change(preset, on, 'effects.loudness.target_lufs', -16);
  assert.equal(sent(own).settings.effects.loudness.target_lufs, -16);
  const off = S.change(preset, on, 'effects.loudness.enabled', false);
  assert.equal(sent(off).settings.effects, undefined);
});

test('a range of marks is sent in seconds, and a backwards one is refused', () => {
  const range = { mode: 'custom', start: 2, end: 5 };
  assert.deepEqual(
    [sent({}, range).range, sent({}, range).startSeconds, sent({}, range).endSeconds],
    ['custom', 2, 5]
  );
  assert.equal(S.rangeProblem(range), undefined);
  assert.ok(S.rangeProblem({ mode: 'custom', start: 5, end: 5 }));
  assert.equal(S.rangeProblem(entire), undefined);
});

test('number boxes turn megabits into the engine’s kilobits and refuse nonsense', () => {
  const field = (path) => S.FIELDS.find((f) => f.path === path);
  assert.equal(S.parseNumber(field('bitrateKbps'), '8.5'), 8500);
  assert.equal(S.parseNumber(field('bitrateKbps'), '0'), undefined);
  assert.equal(S.parseNumber(field('bitrateKbps'), ''), undefined);
  assert.equal(S.parseNumber(field('keyframeDistance'), '2.5'), undefined);
  assert.equal(S.parseNumber(field('crf'), '60'), undefined);
});

test('every setting is listed once', () => {
  const paths = S.FIELDS.map((f) => f.path);
  assert.equal(new Set(paths).size, paths.length);
});

test('presets are searched by every word, favourites first', () => {
  const list = [
    { ...preset, name: 'ProRes', format: 'prores', description: 'QuickTime' },
    { ...preset },
    { ...preset, name: 'Mine', favorite: true, category: 'User' },
  ];
  assert.deepEqual(
    S.searchPresets(list, '').map((p) => p.name),
    ['Mine', preset.name, 'ProRes']
  );
  assert.deepEqual(
    S.searchPresets(list, 'quick prores').map((p) => p.name),
    ['ProRes']
  );
  assert.deepEqual(S.searchPresets(list, 'nothing here'), []);
});

const job = (key, status = 'waiting', project = 'a') => ({
  key,
  status,
  project,
  path: `/out/${key}.mp4`,
  progress: 0,
});
const order = (list) => list.map((j) => j.key);

test('the queue runs in order, or only what was asked for when it is stopped', () => {
  const list = [job(1, 'done'), job(2), job(3)];
  assert.equal(Q.nextJob(list, true, new Set()).key, 2);
  assert.equal(Q.nextJob(list, false, new Set()), undefined);
  assert.equal(Q.nextJob(list, false, new Set([3])).key, 3);
});

test('only waiting exports move, and the running one is not removed', () => {
  const list = [job(1, 'running'), job(2), job(3, 'done'), job(4)];
  assert.deepEqual(order(Q.move(list, 4, -1)), [1, 4, 3, 2]);
  assert.equal(Q.move(list, 2, -1), list);
  assert.equal(Q.move(list, 4, 1), list);
  assert.equal(Q.move(list, 1, 1), list);
  assert.deepEqual(order(Q.remove(list, 1)), [1, 2, 3, 4]);
  assert.deepEqual(order(Q.remove(list, 2)), [1, 3, 4]);
});

test('a failed export can be tried again, a finished one cannot', () => {
  const list = [{ ...job(1, 'failed'), error: 'no', progress: 0.5 }, job(2, 'done')];
  const again = Q.retry(list, 1);
  assert.deepEqual(order(again), [2, 1]);
  assert.deepEqual([again[1].status, again[1].progress, again[1].error], ['waiting', 0, undefined]);
  assert.equal(Q.retry(list, 2), list);
  assert.equal(Q.retry(list, 9), list);
  assert.deepEqual(order(Q.clearFinished([...list, job(3), job(4, 'cancelled')])), [3]);
});

test('leaving a project or losing the engine ends what waits, with a reason', () => {
  const list = [job(1, 'running', 'a'), job(2, 'waiting', 'a'), job(3, 'waiting', 'b')];
  const left = Q.endWaiting(list, Q.LEFT, 'b');
  assert.deepEqual(
    left.map((j) => j.status),
    ['running', 'failed', 'waiting']
  );
  assert.equal(Q.statusText(left[1]), Q.LEFT);
  const gone = Q.endWaiting(list, Q.GONE);
  assert.deepEqual(
    gone.map((j) => j.status),
    ['running', 'failed', 'failed']
  );
});

test('a new name never matches one that is taken', () => {
  assert.equal(Q.freeName('Cut', 'mp4', []), 'Cut.mp4');
  assert.equal(Q.freeName('Cut', 'mp4', ['cut.MP4', 'Cut 2.mp4']), 'Cut 3.mp4');
  assert.equal(Q.freeName('a/b:c', 'mov', []), 'a-b-c.mov');
  assert.equal(Q.freeName('..', 'mov', []), 'Video.mov');
  assert.ok(Q.waitsFor([job(1)], '/OUT/1.mp4'));
  assert.ok(!Q.waitsFor([job(1, 'done')], '/out/1.mp4'));
  assert.deepEqual([Q.folderOf('/a/b.mp4'), Q.fileOf('/a/b.mp4')], ['/a', 'b.mp4']);
});

const P = await import('../src/sections/pro/pro-export-play.ts');

test('the preview plays from its playhead, only inside the range', () => {
  const frame = 0.04;
  assert.deepEqual(P.playSpan(3, 2, 8, frame), { from: 2, to: 8, at: 3 });
  // Outside the range, or on its last frame, it starts at the beginning.
  assert.deepEqual(P.playSpan(1, 2, 8, frame), { from: 2, to: 8, at: 2 });
  assert.deepEqual(P.playSpan(9, 2, 8, frame), { from: 2, to: 8, at: 2 });
  assert.deepEqual(P.playSpan(8 - frame, 2, 8, frame), { from: 2, to: 8, at: 2 });
  assert.equal(P.playSpan(0, 5, 5, frame), undefined);
  assert.equal(P.playSpan(0, 8, 2, frame), undefined);
  assert.equal(P.playSpan(0, 2, NaN, frame), undefined);
  // Where the preview rests afterwards: never past the last frame of the range.
  assert.equal(P.restAt(8, 2, 8, frame), 8 - frame);
  assert.equal(P.restAt(4, 2, 8, frame), 4);
  assert.equal(P.restAt(0, 2, 8, frame), 2);
});

test('the range shown is the one chosen', () => {
  const marks = { in: 1, out: null, area: [3, 4], length: 10 };
  const at = (mode) => P.boundsOf({ mode, start: 5, end: 6 }, marks);
  assert.deepEqual(at('entire'), [0, 10]);
  assert.deepEqual(at('inOut'), [1, 10]);
  assert.deepEqual(at('workArea'), [3, 4]);
  assert.deepEqual(at('custom'), [5, 6]);
  assert.deepEqual(P.boundsOf({ mode: 'workArea' }, { ...marks, area: undefined }), [0, 10]);
  // The out mark is the last frame itself, so one marked frame is one frame long.
  const marked = (from, to) =>
    P.boundsOf({ mode: 'inOut' }, { ...marks, in: from, out: to, frame: 0.5 });
  assert.deepEqual(marked(2, 4), [2, 4.5]);
  assert.deepEqual(marked(2, 2), [2, 2.5]);
  assert.deepEqual(marked(2, 10), [2, 10]);
  assert.ok(P.playSpan(2, ...marked(2, 2), 0.5));
});

test('two jobs at one path: only the second was agreed to replace the file', () => {
  const job = (key, agreed) => ({
    key,
    path: '/out/a.mp4',
    agreed,
    status: 'waiting',
    progress: 0,
  });
  let list = [job(1, null), job(2, 'mark')];
  const agreed = () => Object.fromEntries(list.map((j) => [j.key, j.agreed]));
  assert.deepEqual(agreed(), { 1: null, 2: 'mark' });
  list = Q.move(list, 2, -1);
  assert.deepEqual(agreed(), { 2: 'mark', 1: null });
  for (const key of [1, 2]) list = Q.patch(list, key, { status: 'failed' });
  list = Q.retry(Q.retry(list, 2), 1);
  assert.deepEqual(agreed(), { 2: 'mark', 1: null });
  assert.equal(Q.nextJob(list, true, new Set()).agreed, 'mark');
});

test('a batch gets free names in its folder', () => {
  const list = [{ name: 'Edit' }, { name: 'edit' }, { name: 'a/b' }];
  const found = Q.inFolder(
    '/out',
    list,
    'mp4',
    ['Edit.mp4'],
    [{ path: '/out/edit 2.mp4' }, { path: '/out/sub/a-b.mp4' }]
  );
  assert.deepEqual(
    found.map((e) => e.path),
    ['/out/Edit 3.mp4', '/out/edit 4.mp4', '/out/a-b.mp4']
  );
  assert.equal(found[0].name, 'Edit');
  assert.deepEqual(Q.inFolder('/out', [], 'mp4', [], []), []);
});
