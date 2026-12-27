import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './extensionless.mjs';
const { applyEdit, describe } = await import('../src/sections/agent/agent-edits.ts');
const clip = (Id, Start, Duration, Offset = 0) => ({
  Id,
  AssetId: 'a',
  Track: 1,
  Start,
  Offset,
  Duration,
  Volume: 1,
  FadeIn: 0,
  FadeOut: 0,
  X: 0.5,
  Y: 0.5,
  Scale: 1,
  Text: '',
  Color: '#ffffff',
  FontSize: 64,
});
const project = {
  Id: 'p',
  Name: 'Talk',
  Width: 1920,
  Height: 1080,
  In: 0,
  Out: 0,
  Assets: [
    { Id: 'a', Name: 'a.mp4', Duration: 60, Width: 10, Height: 10, HasAudio: true, Peaks: [1] },
  ],
  Clips: [clip('one', 0, 10), clip('two', 10, 10, 20)],
};
test('an agent can trim, move, layer and fade one clip', () => {
  const p = applyEdit(project, 'update_clip', {
    id: 'two',
    start: 9,
    duration: 5,
    source_in: 30,
    track: 3,
    fade_in: 1,
    volume: 0.5,
  });
  const c = p.Clips[1];
  assert.deepEqual(
    [c.Start, c.Duration, c.Offset, c.Track, c.FadeIn, c.Volume],
    [9, 5, 30, 2, 1, 0.5]
  );
  assert.equal(p.Clips[0], project.Clips[0]);
  assert.equal(project.Clips[1].Start, 10);
});
test('values that do not fit are refused with a reason', () => {
  const update = (args) => () => applyEdit(project, 'update_clip', { id: 'two', ...args });
  assert.throws(update({ duration: 41 }), /duration must be a number from 0.05 to 40/);
  assert.throws(update({ start: 'soon' }), /start must be a number/);
  assert.throws(update({ track: 2.5 }), /whole number/);
  assert.throws(update({ fade_in: 6, fade_out: 6 }), /longer than the clip/);
  assert.throws(update({ text: 'Hi' }), /only applies to titles/);
  assert.throws(update({ id: 'gone' }), /Call get_project/);
  assert.throws(() => applyEdit(project, 'split_clip', { id: 'one', time: 10 }), /inside the clip/);
  // Moving the start inside the source keeps the clip within it.
  assert.equal(
    applyEdit(project, 'update_clip', { id: 'two', source_in: 55 }).Clips[1].Duration,
    5
  );
});
test('titles, cuts, removal and canvas work together', () => {
  let p = applyEdit(project, 'split_clip', { id: 'one', time: 4 });
  assert.deepEqual(
    p.Clips.map((c) => [c.Start, c.Duration]),
    [
      [0, 4],
      [4, 6],
      [10, 10],
    ]
  );
  p = applyEdit(p, 'delete_clip', { id: 'one' });
  assert.equal(p.Clips.length, 2);
  p = applyEdit(p, 'add_title', { text: 'Hello', start: 5, duration: 2 });
  assert.deepEqual([p.Clips[2].Text, p.Clips[2].Track, p.Clips[2].Duration], ['Hello', 2, 2]);
  p = applyEdit(p, 'update_clip', { id: p.Clips[2].Id, color: '#ff0000', font_size: 90 });
  assert.equal(p.Clips[2].Color, '#ff0000');
  p = applyEdit(p, 'set_project', { aspect: '9:16', range_in: 5, range_out: 12 });
  assert.deepEqual([p.Width, p.Height, p.In, p.Out], [1080, 1920, 5, 12]);
  assert.throws(() => applyEdit(p, 'set_project', { aspect: '2:1' }), /16:9/);
});
test('the project summary leaves out waveforms and counts tracks from one', () => {
  const out = describe(project, 3, () => false);
  assert.ok(!JSON.stringify(out).includes('Peaks'));
  assert.deepEqual([out.clips[0].track, out.playhead, out.duration], [2, 3, 20]);
  assert.equal(out.sources[0].ready_to_export, false);
});
test('agents can reuse a source and animate it', () => {
  const p = applyEdit(project, 'add_clip', {
    source_id: 'a',
    start: 2,
    duration: 3,
    track: 4,
    enter: 'pop',
    drift: 'zoom_in',
    fade_out: 1,
  });
  const c = p.Clips[2];
  assert.deepEqual(
    [c.Start, c.Duration, c.Track, c.Enter, c.Drift, c.FadeOut],
    [2, 3, 3, 'pop', 'zoom_in', 1]
  );
  assert.equal(applyEdit(p, 'update_clip', { id: c.Id, enter: 'none' }).Clips[2].Enter, '');
  assert.throws(() => applyEdit(p, 'update_clip', { id: c.Id, exit: 'explode' }), /slide_up/);
  assert.throws(() => applyEdit(p, 'add_clip', { source_id: 'zz' }), /no source/);
  const t = applyEdit(project, 'add_title', {
    text: 'Hi',
    start: 0,
    y: 0.2,
    color: '#00ff00',
    enter: 'slide_up',
  });
  assert.deepEqual(
    [t.Clips[2].Y, t.Clips[2].Color, t.Clips[2].Enter],
    [0.2, '#00ff00', 'slide_up']
  );
});
test('every tool offered to agents is handled', () => {
  const offered = JSON.parse(readFileSync('../src-tauri/src/modules/agents/tools.json', 'utf8'));
  const code = [
    'agent/agent-edits.ts',
    'agent/agent-live.ts',
    'agent/use-agent-tools.ts',
    'pro/pro-agent.ts',
  ]
    .map((f) => readFileSync('src/sections/' + f, 'utf8'))
    .join();
  for (const { name } of offered)
    assert.ok(
      code.includes("case '" + name + "'") || code.includes("tool === '" + name + "'"),
      name
    );
});
