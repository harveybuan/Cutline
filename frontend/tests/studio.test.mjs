import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blank,
  appendAsset,
  parseTime,
  timecode,
  editsText,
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
