import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
import { readFileSync } from 'node:fs';
const P = await import('../src/sections/pro/pro-commands.ts');
const commands = JSON.parse(
  readFileSync(new URL('./fixtures/commands.json', import.meta.url), 'utf8')
);
const command = (id) => commands.find((c) => c.id === id);
const field = (id, name) => P.fieldsOf(command(id)).find((f) => f.name === name);

test('input descriptions become fields', () => {
  assert.deepEqual(field('file.newSequence', 'name'), {
    name: 'name',
    kind: 'text',
    required: true,
    default: undefined,
  });
  assert.equal(field('file.newSequence', 'width').default, '1920');
  assert.deepEqual(field('file.newSequence', 'mix').choices, ['Stereo', 'Mono', '5.1', 'Adaptive']);
  assert.equal(field('file.newColorMatte', 'color').kind, 'color');
  assert.equal(field('file.import', 'paths').kind, 'paths');
  assert.equal(field('clip.speedDuration', 'speed').default, '100');
  assert.equal(field('graphics.newText', 'text').default, 'New Text');
  assert.equal(field('markers.markIn', 'time').kind, 'ticks');
  assert.equal(field('source.setPlayhead', 'time').required, false);
  assert.deepEqual(P.parseParams('{}'), []);
  assert.deepEqual(P.parseParams('as graphics.template.export'), []);
  assert.equal(field('media.makeOffline', 'deleteFiles'), undefined);
});
test('only commands that lack something open a form', () => {
  assert.equal(P.needsForm(command('file.newSequence')), true);
  assert.equal(P.needsForm(command('file.import')), true);
  assert.equal(P.needsForm(command('clip.speedDuration')), true);
  assert.equal(P.needsForm(command('captions.merge')), false);
  assert.equal(P.needsForm(command('file.newBarsAndTone')), true);
  assert.equal(P.needsForm(command('source.insert')), false);
});
test('form values become input and blanks are left out', () => {
  const fields = P.parseParams(
    '{"a":str,"b":u32?,"c":bool?,"d":[id]?,"e":ticks?,"f":"x|y"?,"g":[w,h]?}'
  );
  const { input, errors } = P.toInput(fields, {
    a: 'name',
    b: '',
    c: true,
    d: '1, 2',
    e: '1',
    g: '10x20',
  });
  assert.deepEqual(input, { a: 'name', c: true, d: [1, 2], e: 254016000000, g: [10, 20] });
  assert.deepEqual(errors, {});
  assert.deepEqual(P.toInput(fields, { b: 'z' }).errors, {
    a: 'Required',
    b: 'Enter a number',
  });
});
test('shortcuts match their keys and nothing else', () => {
  const press = (key, code, more = {}) => ({
    key,
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...more,
  });
  assert.ok(P.matches(press('˜', 'KeyN', { metaKey: true, altKey: true }), 'Cmd+Alt+N'));
  assert.ok(P.matches(press('ArrowLeft', 'ArrowLeft', { shiftKey: true }), 'Shift+Left'));
  assert.ok(P.matches(press('?', 'Slash', { metaKey: true, shiftKey: true }), 'Cmd+Shift+/'));
  assert.ok(P.matches(press('i', 'KeyI'), 'I'));
  assert.ok(!P.matches(press('I', 'KeyI', { shiftKey: true }), 'I'));
  assert.equal(P.shortcutText('Cmd+Shift+Z'), '⇧⌘Z');
  for (const c of commands.filter((x) => x.shortcut))
    assert.ok(P.parseShortcut(c.shortcut).key, c.id);
});
test('every command is reachable or kept by the app for a reason', () => {
  const found = new Set(P.searchable(commands).map((c) => c.id));
  const walk = (node) => {
    if (node.command) found.add(node.command.id);
    node.children?.forEach(walk);
  };
  P.menuTree(commands).forEach(walk);
  for (const c of commands.filter((x) => !x.query))
    assert.ok(found.has(c.id) !== Boolean(P.OWN[c.id]), c.id);
  for (const [id, why] of Object.entries(P.OWN)) assert.ok(command(id) && why, id);
});
test('menus keep submenus and hide the engine names', () => {
  const [file] = P.menuTree(commands);
  const made = file.children.find((n) => n.label === 'New');
  assert.ok(made.children.length > 5);
  const all = JSON.stringify(
    P.menuTree(commands).map(function labels(n) {
      return [n.label, n.children?.map(labels)];
    })
  );
  assert.doesNotMatch(all, /FilmCraft|Lumetri|Essential Sound/);
});

test('listed words and label colours become choices', () => {
  assert.deepEqual(P.parseParams('{"a":"asShot"|"custom"?}')[0].choices, ['asShot', 'custom']);
  assert.deepEqual(P.parseParams('{"a":"auto"|"<color space id>"?}')[0].choices, ['auto']);
  assert.equal(P.parseParams('{"a":"Speaker 1"|index}')[0].kind, 'text');
  assert.equal(field('markers.addChapter', 'color').choices.length, 16);
});
test('unsaved work is brought back by the app, which knows whose it is', () => {
  assert.ok(P.OWN['file.recover']);
  assert.ok(!P.searchable(commands).some((c) => c.id === 'file.recover'));
});
test('details the app writes on files are never offered', () => {
  assert.ok(P.isAppDetail('YouTube Video'));
  assert.ok(P.isAppDetail('youtube shift'));
  assert.ok(!P.isAppDetail('Scene'));
});
test('forms name their inputs and take choices from the project', async () => {
  const F = await import('../src/sections/pro/pro-forms.ts');
  const sequence = {
    selection: [5],
    video: [{ id: 2, name: 'V1', items: [{ clip: 5, item: 9, name: 'Take' }] }],
    audio: [],
  };
  const fields = F.formOf(command('media.replaceFootage'));
  assert.deepEqual(
    fields.map((f) => f.label),
    ['File to replace', 'New file']
  );
  assert.equal(F.startValues('media.replaceFootage', fields, sequence).item, '9');
  assert.deepEqual(F.choicesFor('sequence.deleteTracks', 'video', { sequence }).at(-1), [
    '2',
    'V1',
  ]);
  assert.deepEqual(
    F.choicesFor('media.replaceFootage', 'item', {
      files: [
        { item: 9, name: 'a.mp4', type: 'Movie' },
        { item: 3, name: 'S', type: 'Sequence' },
      ],
    }),
    [['9', 'a.mp4']]
  );
  for (const c of commands.filter(
    (x) => x.label.endsWith('…') && !x.query && !P.OWN[x.id] && x.id !== 'clip.editMetadata'
  ))
    for (const f of F.formOf(c))
      assert.ok(f.kind !== 'json' || /rows|cameras/.test(f.name), c.id + ' ' + f.name);
});
