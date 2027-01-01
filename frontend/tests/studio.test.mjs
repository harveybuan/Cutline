import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blank,
  appendAsset,
  parseTime,
  timecode,
  editsText,
  addYouTube,
  linkOriginal,
  needOriginals,
  prepareRender,
} from '../src/sections/studio/project.ts';
const file = {
  Id: 'a',
  Name: 'test.mp4',
  Duration: 200,
  Width: 1920,
  Height: 1080,
  HasAudio: true,
  Peaks: [1, 0],
};
test('marks become a timeline clip and leave the source intact', () => {
  const p = appendAsset(blank(), file, 135, 180);
  assert.equal(p.Clips[0].Offset, 135);
  assert.equal(p.Clips[0].Duration, 45);
  assert.equal(p.Assets[0].Duration, 200);
  assert.equal(appendAsset(p, { ...file, Id: 'b' }).Clips[1].Start, 45);
  assert.throws(() => appendAsset(p, file, 180, 217));
});
test('selection and source use separate snapshots', () => {
  const p = appendAsset(blank(), file, 5, 75);
  p.In = 4;
  p.Out = 15;
  const whole = prepareRender(p, 'timeline');
  assert.equal(whole.In, 0);
  assert.equal(whole.Out, 0);
  assert.equal(prepareRender(p, 'selection').Out, 15);
  assert.equal(prepareRender(p, 'a').Clips[0].Duration, 200);
  assert.equal(p.In, 4);
});
test('undo edits text only while a text field has focus', () => {
  assert.equal(editsText({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(editsText({ tagName: 'TEXTAREA' }), true);
  for (const type of ['range', 'color']) assert.equal(editsText({ tagName: 'INPUT', type }), false);
  assert.equal(editsText({ tagName: 'BUTTON' }), false);
  assert.equal(editsText(null), false);
});
test('mark times round trip and reject invalid clocks', () => {
  assert.equal(parseTime('2:15'), 135);
  assert.equal(parseTime(timecode(3671.43)), 3671.43);
  assert.ok(Number.isNaN(parseTime('0:70')));
  assert.ok(Number.isNaN(parseTime('-1')));
});
const video = { Id: 'abcdefghij1', Title: 'Dr. Who talks', Duration: 100 };
test('YouTube ranges become clips that share one asset per video', () => {
  let p = addYouTube(blank(), video, 40, 30);
  assert.equal(p.Name, 'Dr. Who talks');
  assert.deepEqual([p.Clips[0].Offset, p.Clips[0].Duration], [30, 10]);
  p = addYouTube(p, video, 95, 130);
  assert.equal(p.Assets.length, 1);
  assert.deepEqual([p.Clips[1].Start, p.Clips[1].Offset, p.Clips[1].Duration], [10, 95, 5]);
  assert.equal(needOriginals(p, {}).length, 1);
  assert.equal(needOriginals(p, { [p.Assets[0].Id]: '/x.mp4' }).length, 0);
});
test('linking an original keeps every clip on the same moment', () => {
  const p = addYouTube(blank(), video, 30, 40);
  const own = { ...file, Id: p.Assets[0].Id, Duration: 110 };
  const linked = linkOriginal(p, own, 10);
  assert.deepEqual([linked.Clips[0].Offset, linked.Clips[0].Duration], [40, 10]);
  assert.equal(linked.Assets[0].Linked, true);
  assert.equal(linked.Assets[0].YouTube, video.Id);
  assert.equal(linked.Assets[0].Name, 'Dr. Who talks');
  assert.deepEqual(linked.Assets[0].Peaks, [1, 0]);
  // Later clips from YouTube land on the original with the same shift, and a correction moves them back.
  assert.equal(addYouTube(linked, video, 50, 60).Clips[1].Offset, 60);
  assert.equal(linkOriginal(linked, own, 4).Clips[0].Offset, 34);
  // A shorter original trims a clip instead of pointing past its end.
  assert.equal(linkOriginal(p, { ...own, Duration: 35 }, 0).Clips[0].Duration, 5);
});

test('a file counts as shown only once there is a picture of it', async () => {
  const { viewOf } = await import('../src/sections/studio/visible.ts');
  const view = async (good, kept) => {
    const made = [];
    const make = async (again) => (made.push(again), again ? 'small' : 'same');
    const shown = await viewOf('original', kept, async (p) => good.includes(p), make).catch(
      (e) => e.message
    );
    return [shown, made];
  };
  assert.deepEqual(await view(['original']), ['original', []]);
  // The same picture under another name is tried before it is encoded again.
  assert.deepEqual(await view(['same', 'small']), ['same', [false]]);
  assert.deepEqual(await view(['small']), ['small', [false, true]]);
  assert.deepEqual(await view(['original', 'kept'], 'kept'), ['kept', []]);
  assert.deepEqual(await view(['small'], 'kept'), ['small', [true]]);
  const [failed, tried] = await view([]);
  assert.match(failed, /cannot show a preview/);
  assert.deepEqual(tried, [false, true]);
});
