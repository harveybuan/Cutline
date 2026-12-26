import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './extensionless.mjs';
const { search, refusal } = await import('../src/sections/pro/pro-agent.ts');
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
