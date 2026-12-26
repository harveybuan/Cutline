import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
import { readFileSync } from 'node:fs';

const G = await import('../src/sections/pro/pro-graphics-model.ts');
const C = await import('../src/sections/pro/pro-text-model.ts');
const T = await import('../src/sections/pro/pro-transcript-model.ts');
const O = await import('../src/sections/pro/pro-graphics-tool.ts');

test('choosing layers keeps one and puts the last clicked first', () => {
  assert.deepEqual(G.clickLayers([0], 2, {}), [2]);
  assert.deepEqual(G.clickLayers([0], 2, { shift: true }), [2, 0]);
  assert.deepEqual(G.clickLayers([2, 0], 2, { shift: true }), [0]);
  assert.deepEqual(G.clickLayers([2, 0], 0, { meta: true }), [2]);
  assert.deepEqual(G.clickLayers([2], 2, { meta: true }), [2]);
  assert.deepEqual(G.clickLayers([2], 1, { meta: true }), [2]);
});
test('a dragged layer only moves between places that exist', () => {
  assert.equal(G.dropPlace(0, 2, 3), 2);
  for (const bad of [
    [1, 1],
    [0, 3],
    [-1, 0],
    [NaN, 0],
  ])
    assert.equal(G.dropPlace(...bad, 3), undefined);
});
test('chosen text is counted in characters, and numbers that are not numbers are left', () => {
  assert.deepEqual(G.chosenPart('a😀bc', 0, 3), { start: 0, end: 2 });
  assert.deepEqual(G.chosenPart('abc', 3, 1), { start: 1, end: 3 });
  assert.equal(G.chosenPart('abc', 2, 2), undefined);
  assert.equal(G.typed(''), undefined);
  assert.equal(G.typed('x'), undefined);
  assert.equal(G.typed('900', 0, 45), 45);
});
test('a second copy of a layer takes its values, styles, keyframes and place', () => {
  const now = {
    text: { Text: 'Hi' },
    name: { Text: '' },
    vertical: { Bool: false },
    fill_color: { Color: [1, 0, 0, 0.5] },
    position: { Vec2: { x: 3, y: 4 } },
    align: { Choice: 2 },
  };
  const clip = {
    id: 9,
    start: 100,
    source_in: 10,
    speed: 1,
    effects: [{ params: { size: { keyframes: [{ time: 30, value: { Float: 50 } }] }, text: {} } }],
  };
  const layer = {
    layer: 1,
    kind: 'text',
    name: 'Hi',
    effectIndex: 0,
    text: 'Hi',
    styles: [{ start: 0, end: 1, fill: [0, 1, 0, 1], fauxBold: true, caps: 2 }],
  };
  const steps = G.duplicateSteps(clip, layer, now);
  assert.deepEqual(
    steps.map((s) => s.command),
    [
      'graphics.newText',
      'graphics.set',
      'graphics.setCharStyle',
      'graphics.set',
      'graphics.arrangeLayer',
    ]
  );
  assert.deepEqual(steps[1].input.props.position, [3, 4]);
  assert.equal(steps[1].input.props.name, 'Hi copy');
  assert.deepEqual(steps[2].input.style, {
    color: [0, 1, 0, 1],
    bold: true,
    caps: 'small caps',
  });
  assert.equal(steps[3].input.time, 120);
  assert.equal(steps[4].input.to, 2);
  const shape = G.duplicateSteps(
    { ...clip, effects: [] },
    { ...layer, kind: 'Path', styles: [] },
    { shape: { Choice: 3 }, points: { Curve: [[0, 0]] } }
  );
  assert.deepEqual(shape[0].input, { clip: 9, shape: 'path', points: [[0, 0]] });
});
test('several layers are deleted from the front', () => {
  assert.deepEqual(
    G.deleteSteps(1, [0, 2, 1]).map((s) => s.input.layer),
    [2, 1, 0]
  );
});
test('one change goes to other titles only when they have the same kind of layer', () => {
  const clips = [
    { clip: 1, effects: [{ effect: 'motion' }, { effect: 'graphic_text' }] },
    { clip: 2, effects: [{ effect: 'graphic_text' }] },
    { clip: 3, effects: [{ effect: 'graphic_shape' }] },
  ];
  assert.deepEqual(G.sameLayer(clips, [1, 2, 3], 1, 0), [1, 2]);
  assert.deepEqual(G.sameLayer(clips, [1, 3], 1, 0), []);
  assert.deepEqual(G.sameLayer(clips, [2], 1, 0), []);
  assert.deepEqual(G.sameLayer(clips, [1, 2], 1, 5), []);
});
test('templates are found by folder and by every word', () => {
  const list = [
    { name: 'Slab', category: 'Lower Thirds', description: 'a name', tags: ['x'] },
    { name: 'Roll', category: 'Credits', description: '', tags: [] },
  ];
  assert.deepEqual(G.folders(list), ['Credits', 'Lower Thirds']);
  assert.equal(G.findTemplates(list, '', 'name slab').length, 1);
  assert.equal(G.findTemplates(list, 'Credits', 'slab').length, 0);
  assert.equal(G.findTemplates(list, '', '').length, 2);
  const open = G.exposable([{ layer: 0, kind: 'Rectangle', name: 'Box' }]);
  assert.deepEqual(
    open.map((e) => e.param),
    ['fill_color', 'position', 'enabled']
  );
});
test('typing is asked for once, and not for long', () => {
  O.askTyping();
  assert.equal(O.takeTyping(), true);
  assert.equal(O.takeTyping(), false);
  O.askTyping();
  assert.equal(O.takeTyping(Date.now() + 5000), false);
});

const captions = [
  { id: 1, start: 0, end: 10, text: 'One two' },
  { id: 2, start: 30, end: 40, text: 'two (three)' },
  { id: 3, start: 40, end: 50, text: 'Two' },
];
test('clicks choose captions', () => {
  assert.deepEqual(C.selectInput([1, 2, 3], 3, 1, { shift: true }), { captions: [1, 2, 3] });
  assert.deepEqual(C.selectInput([1, 2, 3], 2, 1, { meta: true }), {
    captions: [2],
    toggle: true,
  });
  assert.deepEqual(C.selectInput([1, 2, 3], 2, 99, { shift: true }), { captions: [2] });
  assert.deepEqual(C.selectInput([1, 2, 3], 2, undefined, {}), { captions: [2] });
});
test('find and replace takes the words as they are and never leaves a caption empty', () => {
  assert.equal(C.matches(captions, 'TWO').length, 3);
  assert.equal(C.matches(captions, 'two', true).length, 2);
  assert.equal(C.matches(captions, '').length, 0);
  assert.equal(C.replaced('a (b) a', '(b)', '$&'), 'a $& a');
  assert.deepEqual(
    C.replaceSteps(captions, 'two', '').map((s) => s.input.text),
    ['One ', ' (three)']
  );
  assert.equal(C.step(-1, -1, 3), 2);
  assert.equal(C.step(2, 1, 3), 0);
  assert.equal(C.step(0, 1, 0), -1);
});
test('a caption goes between two only when there is room', () => {
  assert.deepEqual(C.gapAfter(captions, 1, 15, 2), { time: 10, length: 15 });
  assert.equal(C.gapAfter(captions, 2, 15, 2), undefined);
  assert.deepEqual(C.gapAfter(captions, 3, 15, 2), { time: 50, length: 15 });
  assert.equal(C.gapAfter(captions, 9, 15, 2), undefined);
});

// Two lines of three words, in two passages.
const spots = [0, 0, 0, 30, 30, 30].map((top, i) => ({ top, left: (i % 3) * 50 }));
const passages = [
  { from: 0, to: 1 },
  { from: 2, to: 5 },
];
const key = (name, more = {}) => ({
  key: name,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...more,
});
test('the keyboard moves by word, line and passage', () => {
  const to = (name, from, more) => T.moveBy(key(name, more), [from, from], spots, passages)[1];
  assert.equal(to('ArrowRight', 2), 3);
  assert.equal(to('ArrowLeft', 0), 0);
  assert.equal(to('ArrowDown', 1), 4);
  assert.equal(to('ArrowUp', 5), 2);
  assert.equal(to('ArrowUp', 1), 1);
  assert.equal(to('ArrowDown', 4), 4);
  assert.equal(to('Home', 5), 3);
  assert.equal(to('End', 0), 2);
  assert.equal(to('ArrowRight', 0, { metaKey: true }), 2);
  assert.equal(to('ArrowDown', 0, { metaKey: true }), 5);
  assert.equal(to('ArrowUp', 4, { altKey: true }), 2);
  assert.equal(to('ArrowUp', 2, { altKey: true }), 0);
  assert.equal(to('ArrowDown', 1, { altKey: true }), 5);
  assert.deepEqual(
    T.moveBy(key('ArrowRight', { shiftKey: true }), [1, 2], spots, passages),
    [1, 3]
  );
  assert.equal(T.moveBy(key('x'), [0, 0], spots, passages), undefined);
  assert.equal(T.moveBy(key('End'), [0, 0], [], []), undefined);
});
test('a word is corrected in its file, also when it is said more than once', () => {
  const whole = {
    language: 'en',
    speakers: [{ name: 'Me' }],
    words: [
      { text: 'won', start: 10, end: 20, speaker: 0 },
      { text: 'won', start: 50, end: 60, confidence: 0.4 },
      { text: 'two', start: 70, end: 80 },
    ],
  };
  // The clip begins at 100 on the timeline and shows the file from 40 at double speed.
  const clip = { start: 100, sourceIn: 40, speed: 2 };
  const fix = (word, text) => T.corrected(whole, word, clip, text);
  const made = fix({ text: 'won', start: 105, end: 110 }, ' one ');
  assert.deepEqual(made.words[1], { text: 'one', start: 50, end: 60, confidence: 1 });
  assert.deepEqual([made.words[0], made.words[2]], [whole.words[0], whole.words[2]]);
  assert.equal(whole.words[1].text, 'won');
  assert.equal(fix({ text: 'gone', start: 105, end: 110 }, 'one'), undefined);
  assert.equal(fix({ text: 'won', start: 105, end: 110 }, '  '), undefined);
});
test('the cost is said before transcribing, and nothing when there is nothing to do', () => {
  assert.equal(T.costOf({ items: [] }), undefined);
  assert.equal(T.costOf(undefined), undefined);
  const said = T.costOf({ items: [1], durationSeconds: 600, parts: 3, needBytes: 5e8 });
  assert.match(said, /About 10 min of sound, in 3 parts\. Needs about 500 MB/);
});
test('every command the title and text panels send is one the engine has', () => {
  const known = new Set(
    JSON.parse(readFileSync(new URL('./fixtures/commands.json', import.meta.url), 'utf8')).map(
      (c) => c.id
    )
  );
  // Sent by name in these files but not in the list of the menus.
  for (const id of ['effects.setParam', 'state.inspect']) known.add(id);
  const folder = new URL('../src/sections/pro/', import.meta.url);
  const files = [
    'graphics',
    'graphics-properties',
    'graphics-layers',
    'graphics-style',
    'graphics-timing',
    'graphics-templates',
    'graphics-template-settings',
    'graphics-model',
    'text',
    'text-captions',
    'text-find',
    'text-style',
    'text-track',
    'text-model',
    'transcript',
    'transcript-setup',
    'transcript-words',
    'transcript-search',
    'transcript-voice',
    'transcript-tidy',
  ];
  for (const name of files) {
    const text = readFileSync(new URL(`pro-${name}.ts${/model/.test(name) ? '' : 'x'}`, folder));
    for (const [, id] of String(text).matchAll(
      /'((?:graphics|captions|transcript|tts|source|jobs|fonts)\.[\w.]+)'/g
    ))
      assert.ok(known.has(id), `${id} in ${name}`);
  }
});
