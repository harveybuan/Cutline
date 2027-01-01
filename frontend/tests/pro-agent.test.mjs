import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './extensionless.mjs';
const { search, refusal, clicksOf } = await import('../src/sections/pro/pro-agent.ts');
const commands = JSON.parse(readFileSync('tests/fixtures/commands.json', 'utf8'));

test('agents get editing commands and never files, downloads, settings or uploads', () => {
  for (const id of ['edit.rippleDelete', 'effects.apply', 'captions.add', 'mixer.setStrip'])
    assert.equal(refusal(id), undefined, id);
  for (const id of [
    'file.save',
    'file.open',
    'file.saveAsTemplate',
    'file.exportMedia',
    'file.exportFrame',
    'export.queue.add',
    'captions.export',
    'clip.extractAudio',
    'labels.deletePreset',
    'media.createProxies',
    'transcript.downloadModel',
    'tts.preview',
    'tts.downloadVoices',
    'audio.voiceover.start',
    'audio.voiceover.settings',
    'prefs.set',
    // Measured: these are the open families' only commands that change saved settings.
    'media.toggleProxies',
    'sequence.selectionFollowsPlayhead',
    'edit.undo',
    'edit.redo',
    'project.cleanUpBackups',
    'project.viewPreset.delete',
    'a.commandFromANewerEngine',
  ])
    assert.ok(refusal(id), id);
  assert.ok(!commands.some((c) => /upload|publish/i.test(c.id)));
});
test('an agent never chooses where a file is written', () => {
  // Reading a file the user named is what import_file has always done.
  assert.equal(refusal('file.import', { paths: ['/a.mp4'] }), undefined);
  assert.equal(refusal('masks.add', { path: { vertices: [] } }), undefined);
  for (const place of ['path', 'dir', 'destination'])
    assert.ok(refusal('clip.nest', { [place]: '/a' }), place);
  assert.ok(refusal('tts.create', { text: 'Hello', dir: '/' }));
  const takes = /"(path|paths|dir|destination|folder)"/;
  const open = commands.filter((c) => takes.test(c.params) && !refusal(c.id, { path: '/a' }));
  assert.deepEqual(open.map((c) => c.id).sort(), [
    'captions.import',
    'effects.list',
    'file.import',
    'file.importAaf',
    'file.importImageSequence',
    'graphics.newFromFile',
    'lumetri.setInputLut',
    'lumetri.setLook',
    'masks.add',
    'masks.set',
    'media.relink',
  ]);
});
test('a search ranks commands that match every word first', () => {
  const found = search(commands, 'ripple delete', (c) => c.id + ' ' + c.label);
  assert.equal(found[0].id, 'edit.rippleDelete');
  assert.deepEqual(
    search(commands, 'zzz', (c) => c.id),
    []
  );
});

test('the tools for looks are on the list, and agents get no other way into the library', () => {
  const tools = JSON.parse(readFileSync('../src-tauri/src/modules/agents/tools.json', 'utf8'));
  const named = (name) => tools.find((t) => t.name === name)?.inputSchema;
  assert.deepEqual(named('apply_look').required, ['look', 'clips']);
  assert.ok(named('list_looks'));
  // A tool takes the id of a look and never a file or a folder.
  const given = Object.keys({
    ...named('apply_look').properties,
    ...named('list_looks').properties,
  });
  assert.deepEqual(given.sort(), ['clips', 'look', 'slot', 'strength', 'words']);
  for (const id of ['library.folder', 'library.apply', 'grade.save', 'grade.remove', 'lut.import'])
    assert.ok(refusal(id), id);
});

test('an agent points at an object in parts of the picture', () => {
  assert.deepEqual(clicksOf({ x: 0.5, y: 1 }), [[0.5, 1, 1]]);
  assert.deepEqual(clicksOf({ box: [0.1, 0.2, 0.8, 0.9], add: [[0.5, 0.5]], remove: [[0, 0]] }), [
    [0.1, 0.2, 2],
    [0.8, 0.9, 3],
    [0.5, 0.5, 1],
    [0, 0, 0],
  ]);
  // Pixels instead of parts are the likeliest mistake.
  for (const wrong of [
    {},
    { x: 0.5 },
    { x: 640, y: 360 },
    { box: [0, 0, 1920, 1080] },
    { box: [0, 1] },
  ])
    assert.throws(() => clicksOf(wrong), /from 0 to 1/);
  assert.throws(() => clicksOf({ x: 0.5, y: 0.5, remove: [0.1, 0.2] }), /remove must be/);
  const tools = JSON.parse(readFileSync('../src-tauri/src/modules/agents/tools.json', 'utf8'));
  const { inputSchema } = tools.find((tool) => tool.name === 'mask_object');
  assert.deepEqual(inputSchema.required, ['clip', 'time']);
});
