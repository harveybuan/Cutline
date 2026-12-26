import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';

// The app's side of every call, kept by the test.
const asked = [];
const fail = new Set();
let lost = [];
let open = { path: '/edits/a.fcproj', dirty: true, playhead: 0 };
globalThis.isTauri = true;
globalThis.window = {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command, { method, params, ...rest } = {}) => {
      const name = method ?? command;
      const step = name === 'run' ? params.command : name;
      asked.push([step, params?.input ?? params ?? rest]);
      if (fail.has(step)) throw 'no';
      if (command === 'engine_save_as') return '/out/a.mp4';
      if (step === 'mark') return 'the file seen';
      if (command === 'engine_pack') return { missing: [] };
      if (command === 'engine_edit') return { Path: `/edits/${rest.id}.fcproj`, Exists: true };
      if (step === 'file.open') open = { ...open, path: params.input.path };
      if (step === 'state') return open;
      if (step === 'file.recoveryList') return { result: lost, state: open };
      if (step === 'file.saveAs') open = { ...open, path: params.input.path };
      if (step === 'file.listAutoSaves') return { result: { dir: '/old', files: [] }, state: open };
      return { result: null, state: open };
    },
  },
  addEventListener: () => {},
  dispatchEvent: () => {},
};
const S = await import('../src/sections/pro/pro-session.ts');
const { unpack } = S;
const steps = () => asked.splice(0).map(([name]) => name);

for (const step of ['unpack', 'engine_unpacked'])
  test(`the edit on screen stays open when ${step} fails`, async () => {
    fail.add(step);
    await assert.rejects(unpack('b', '/file/Edit/Edit.fcproj'));
    fail.clear();
    assert.equal(open.path, '/edits/a.fcproj');
    const done = steps();
    assert.ok(done.includes('file.save') && !done.includes('file.open'), String(done));
  });
test('an edit that is replaced on screen is read again', async () => {
  await unpack('a', '/file/Edit/Edit.fcproj');
  assert.ok(steps().includes('file.open'));
  await unpack('b', '/file/Edit/Edit.fcproj');
  assert.ok(!steps().includes('file.open'));
});

test('going back to a version is one step of the engine, and only for this project', async () => {
  open = { ...open, path: '/edits/a.fcproj', dirty: false };
  asked.splice(0);
  await S.restoreVersion('/edits/a.fcproj', '/old/a-x.fcproj');
  const [, input] = asked.find(([name]) => name === 'restore');
  assert.equal(input.version, '/old/a-x.fcproj');
  assert.match(input.name, /^a-[-\d_]+-\d{10}\.fcproj$/);
  await assert.rejects(S.restoreVersion('/edits/b.fcproj', '/old/b-x.fcproj'));
  assert.ok(!steps().includes('file.open'));
});
test('an edit that cannot be saved is not put away for another one', async () => {
  open = { ...open, path: '/edits/a.fcproj', dirty: true };
  asked.splice(0);
  fail.add('file.save');
  await assert.rejects(S.pack('b'), /stays open/);
  fail.clear();
  assert.ok(!steps().includes('file.open'));
  await S.pack('b');
  const order = steps().filter((name) => /^file\./.test(name));
  assert.deepEqual(order, ['file.save', 'file.open']);
});
test('lost work is offered only for the edit it belongs to, and the saved one is kept', async () => {
  open = { ...open, path: '/edits/a.fcproj', dirty: false };
  lost = [
    { id: '1', projectPath: '/edits/b.fcproj', savedUnix: 9 },
    { id: '2', projectPath: '/edits/a.fcproj', savedUnix: 5 },
    { id: '3', projectPath: '/edits/a.fcproj', savedUnix: 7 },
  ];
  assert.equal((await S.lostWork('/edits/a.fcproj')).id, '3');
  assert.equal(await S.lostWork('/edits/c.fcproj'), undefined);
  asked.splice(0);
  await S.recoverWork('/edits/a.fcproj', lost[2]);
  const [, input] = asked.find(([name]) => name === 'recover');
  assert.equal(input.id, '3');
  assert.match(input.name, /^a-[-\d_]+-\d{10}\.fcproj$/);
  await assert.rejects(S.recoverWork('/edits/b.fcproj', lost[0]));
});

test('agreeing to replace a file counts for one export only', async () => {
  const E = await import('../src/sections/pro/engine.ts');
  assert.equal(E.takeConsent('/out/a.mp4'), null);
  assert.equal(await E.pickSave('a.mp4', ['mp4']), '/out/a.mp4');
  assert.equal(E.takeConsent('/out/a.mp4'), 'the file seen');
  assert.equal(E.takeConsent('/out/a.mp4'), null);
});
