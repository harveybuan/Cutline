// The page's side of updating, against a pretend host.
import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';

const host = { asked: [], answers: {} };
globalThis.isTauri = true;
globalThis.window = {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    unregisterCallback: () => {},
    invoke: async (cmd, args) => {
      host.asked.push([cmd, args]);
      return host.answers[cmd]?.(args);
    },
  },
};
const U = await import('../src/sections/studio/update.ts');
const F = await import('../src/sections/studio/freeze.ts');
const asked = () => host.asked.map(([cmd]) => cmd).filter((cmd) => cmd.startsWith('update_'));
const found = (Newer) => ({ Version: '1.0.0', Newer, Notes: 'More.', Off: null });
const idle = {
  saved: 'Saved on Mac',
  busy: '',
  recording: false,
  clips: 0,
  exports: false,
  taking: false,
};

test('the notice is shown once for a version, until the next one', () => {
  const answer = found('1.1.0');
  assert.equal(U.noticed({ answer, auto: true, later: '' }), '1.1.0');
  assert.equal(U.noticed({ answer, auto: true, later: '1.1.0' }), null);
  assert.equal(U.noticed({ answer: found('1.2.0'), auto: true, later: '1.1.0' }), '1.2.0');
  assert.equal(U.noticed({ answer, auto: false, later: '' }), null);
  assert.equal(U.noticed({ answer: found(null), auto: true, later: '' }), null);
  assert.equal(U.noticed({ auto: true, later: '' }), null);
  assert.deepEqual(U.readChoices(null), { auto: true, later: '' });
  assert.deepEqual(U.readChoices('{'), { auto: true, later: '' });
  assert.deepEqual(U.readChoices('{"auto":false,"later":"1.1.0"}'), {
    auto: false,
    later: '1.1.0',
  });
});

test('every reason the page has to wait is named, and the unknown is one', () => {
  assert.equal(U.pageRefusal(idle), null);
  assert.equal(U.pageRefusal({ ...idle, saved: 'Local project' }), null);
  for (const [change, why] of [
    [{ saved: 'Saving…' }, /still being saved/],
    [{ saved: 'Save failed' }, /could not be saved/],
    [{ saved: 'anything else' }, /still being saved/],
    [{ busy: 'Importing' }, /Importing/],
    [{ recording: true }, /recorded/],
    [{ clips: 1 }, /clip/],
    [{ exports: true }, /export/i],
    [{ taking: true }, /voice-over/],
  ])
    assert.match(U.pageRefusal({ ...idle, ...change }), why);
});

test('a question of its own fails quietly, one the user asked says why', async () => {
  host.answers = {
    update_check: () => Promise.reject('GitHub could not be reached.'),
  };
  await U.check(false);
  assert.equal(U.read().failed, '');
  await U.check(true);
  assert.equal(U.read().failed, 'GitHub could not be reached.');
  assert.equal(U.read().asking, false);
  U.choose({ auto: false });
  host.asked = [];
  await U.check(false);
  assert.deepEqual(asked(), []);
  U.choose({ auto: true });
});

const later = () => {
  let done;
  let fail;
  const promise = new Promise((a, b) => ([done, fail] = [a, b]));
  return { promise, done, fail };
};
const settle = () => new Promise((done) => setTimeout(done, 5));
const sent = (name) => host.asked.filter(([c]) => c === name).map(([, args]) => args);
/** A fresh try with a version to install and a host that answers at once. */
async function fresh(answers = {}) {
  U.cancel();
  host.answers = { update_check: () => found('1.1.0'), ...answers };
  await U.check(true);
  host.asked = [];
}

test('nothing is downloaded or replaced while the page has something to lose', async () => {
  await fresh();
  await U.install(async () => ({ ...idle, busy: 'Rendering' }));
  assert.deepEqual(asked(), []);
  assert.match(U.read().failed, /Rendering/);
  assert.equal(U.read().stage, 'idle');
  await U.install(() => Promise.reject(Error('who knows')));
  assert.deepEqual(asked(), []);
  // Asked again after the download, with everything new refused by then.
  const seen = [];
  await U.install(async () => {
    seen.push(F.frozen());
    return { ...idle, exports: seen.length > 1 };
  });
  assert.deepEqual(seen, [false, true]);
  assert.deepEqual(asked(), ['update_download']);
  assert.match(U.read().failed, /export/i);
  assert.equal(F.frozen(), false);
});

test('work that has not ended keeps the update waiting, and none starts while it installs', async () => {
  await fresh();
  const slow = later();
  const tool = F.counted(() => slow.promise);
  assert.ok(F.atWork());
  await U.install(async () => idle);
  assert.deepEqual(asked(), []);
  assert.match(U.read().failed, /agent or an export/i);
  slow.done();
  await tool;
  assert.equal(F.atWork(), false);
  F.freeze(true);
  await assert.rejects(
    F.counted(async () => 1),
    /installing an update/
  );
  assert.throws(() => F.unfrozen(), /installing an update/);
  F.freeze(false);
});

test('a save that failed is not forgotten when the bar says all is well', async () => {
  await assert.rejects(F.keeping('a', () => Promise.reject(Error('disk full'))));
  await F.keeping('b', async () => {});
  assert.ok(F.unsavedWork());
  assert.match(U.pageRefusal({ ...idle, unsaved: true }), /could not be saved/);
  await F.keeping('a', async () => {});
  assert.equal(F.unsavedWork(), false);
});

test('a cancel counts in every step, and nothing of that attempt goes on', async () => {
  for (const step of ['first check', 'download', 'last check', 'install']) {
    const held = later();
    const wait = (at) => (step === at ? held.promise : undefined);
    await fresh({
      update_download: () => wait('download'),
      update_install: () => wait('install'),
    });
    let checks = 0;
    const running = U.install(async () => {
      checks += 1;
      await wait(checks === 1 ? 'first check' : 'last check');
      return idle;
    });
    await settle();
    U.cancel();
    assert.equal(sent('update_cancel').length, 1, step);
    // The host answers the install it was asked to cancel.
    if (step === 'install') held.fail('Cancelled');
    else held.done();
    await running;
    assert.deepEqual([U.read().stage, U.read().failed, F.frozen()], ['idle', '', false], step);
    const before = { 'first check': [], download: ['update_download'] }[step] ?? [
      'update_download',
    ];
    assert.deepEqual(
      asked().filter((c) => c !== 'update_cancel'),
      step === 'install' ? ['update_download', 'update_install'] : before,
      step
    );
  }
});

test('Update pressed twice is one attempt, and a cancelled one never disturbs the next', async () => {
  const first = later();
  await fresh({ update_download: () => first.promise });
  const running = U.install(async () => idle);
  await U.install(async () => idle);
  await settle();
  assert.equal(sent('update_download').length, 1);
  U.cancel();
  const second = later();
  host.answers.update_download = () => second.promise;
  const again = U.install(async () => idle);
  await settle();
  first.done();
  await running;
  assert.equal(U.read().stage, 'downloading');
  const numbers = sent('update_download').map((a) => a.attempt);
  assert.notEqual(numbers[0], numbers[1]);
  second.done();
  await again;
  assert.deepEqual(
    sent('update_install').map((a) => a.attempt),
    [numbers[1]]
  );
  // It stays so until the app has started again.
  assert.deepEqual([U.read().stage, F.frozen()], ['installing', true]);
  assert.equal(sent('update_download')[0].version, '1.1.0');
  U.cancel();
  await U.install(async () => idle);
  assert.equal(sent('update_install').length, 1);
});
