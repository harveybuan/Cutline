import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
import { readFileSync, readdirSync } from 'node:fs';

const kept = {};
globalThis.localStorage = {
  getItem: (k) => kept[k] ?? null,
  setItem: (k, v) => (kept[k] = v),
  removeItem: (k) => delete kept[k],
};
const A = await import('../src/sections/pro/pro-actions.ts');
const P = await import('../src/sections/pro/pro-commands.ts');
const K = await import('../src/sections/pro/pro-keymap.ts');
const press = (code, key, more = {}) => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...more,
});

test('actions join the menus, the search and the keys', () => {
  let ran = 0;
  A.defineActions([
    { id: 'app.test.one', label: 'One', menu: ['View', 'More'], key: 'Shift+F9', run: () => ran++ },
    { id: 'app.test.two', label: 'Two', run: () => {} },
  ]);
  const commands = A.actionCommands();
  const view = P.menuTree(commands).find((n) => n.label === 'View');
  assert.equal(view.children[0].children[0].command.id, 'app.test.one');
  assert.equal(P.searchable(commands).length, 2);
  const find = (p) => K.commandFor(p, commands, K.byId(A.actionKeys()), false)?.id;
  assert.equal(find(press('F9', 'F9', { shiftKey: true })), 'app.test.one');
  assert.equal(A.runAction('app.test.one'), true);
  assert.equal(ran, 1);
  assert.equal(A.runAction('edit.cut'), false);
});
test('a chosen key replaces the first one, can be none, and can be reset', () => {
  let told = 0;
  const stop = A.onActions(() => told++);
  const keyOf = (id) => A.actionKeys().find((e) => e.id === id).shortcuts[0]?.keys;
  A.setActionKey('app.test.one', 'F8');
  assert.equal(keyOf('app.test.one'), 'F8');
  assert.equal(told, 1);
  assert.deepEqual(JSON.parse(kept['cutline.action-keys']), { 'app.test.one': 'F8' });
  A.setActionKey('app.test.one', '');
  assert.equal(keyOf('app.test.one'), undefined);
  A.resetActionKeys();
  assert.equal(keyOf('app.test.one'), 'Shift+F9');
  assert.equal(A.actionKeys(), A.actionKeys());
  stop();
  assert.deepEqual(A.parseKeys('broken'), {});
  assert.deepEqual(A.parseKeys('{"a":1,"b":"F1"}'), { b: 'F1' });
});
const folder = new URL('../src/sections/pro/', import.meta.url);
const sources = readdirSync(folder)
  .filter((n) => n.endsWith('.ts') || n.endsWith('.tsx'))
  .map((name) => [name, readFileSync(new URL(name, folder), 'utf8')]);
/** Loads every file that lists actions, and gives what they listed. */
async function registered() {
  for (const [name, text] of sources)
    if (name !== 'pro-actions.ts' && text.includes('defineActions('))
      await import(new URL(name, folder));
  return A.actionKeys().filter((e) => !e.id.startsWith('app.test.'));
}

test('first keys of actions are written well, are free and appear once', async () => {
  const engine = JSON.parse(
    readFileSync(new URL('./fixtures/commands.json', import.meta.url), 'utf8')
  );
  const ids = new Set();
  for (const [, text] of sources)
    for (const [, id] of text.matchAll(/^\s*id: '(app\.[\w.]+)'/gm)) {
      assert.ok(!ids.has(id), id + ' is there twice');
      ids.add(id);
    }
  const used = new Map(Object.entries(K.RESERVED));
  for (const c of engine) if (c.shortcut && !P.OWN[c.id]) used.set(c.shortcut, c.id);
  for (const { id } of await registered()) {
    const first = A.defaultActionKey(id);
    if (!first) continue;
    assert.ok(!used.has(first), `${first} of ${id} belongs to ${used.get(first)}`);
    assert.ok(P.parseShortcut(first)['key'], first);
    used.set(first, id);
  }
});
test('only what cannot be a command is kept by the app', () => {
  assert.deepEqual(Object.keys(K.RESERVED).sort(), [
    'Cmd+C',
    'Cmd+Shift+P',
    'Cmd+Shift+Z',
    'Cmd+V',
    'Cmd+X',
    'Cmd+Z',
  ]);
});
test('tools, playback and timeline zoom are actions with the keys they had', async () => {
  await registered();
  const wanted = {
    V: 'app.tool.select',
    A: 'app.tool.forward',
    'Shift+A': 'app.tool.backward',
    B: 'app.tool.ripple',
    N: 'app.tool.roll',
    R: 'app.tool.rate',
    C: 'app.tool.razor',
    Y: 'app.tool.slip',
    U: 'app.tool.slide',
    H: 'app.tool.hand',
    Z: 'app.tool.zoom',
    Space: 'app.playback.toggle',
    J: 'app.playback.reverse',
    K: 'app.playback.stop',
    L: 'app.playback.forward',
    '=': 'app.timeline.zoomIn',
    '-': 'app.timeline.zoomOut',
    '\\': 'app.timeline.zoomToFit',
  };
  for (const [first, id] of Object.entries(wanted)) assert.equal(A.defaultActionKey(id), first, id);
  assert.equal(A.isAction('app.tool.remix'), true);
  assert.equal(A.defaultActionKey('app.tool.remix'), null);
});
test('a tool action gives the timeline its tool, and its key can change', async () => {
  await registered();
  const T = await import('../src/sections/pro/pro-key-tools.ts');
  assert.equal(T.readTool(), 'select');
  const commands = A.actionCommands();
  const find = (p) => K.commandFor(p, commands, K.byId(A.actionKeys()), true)?.id;
  assert.equal(find(press('KeyC', 'c')), 'app.tool.razor');
  A.runAction(find(press('KeyC', 'c')));
  assert.equal(T.readTool(), 'razor');
  A.setActionKey('app.tool.razor', 'F6');
  assert.equal(find(press('KeyC', 'c')), undefined);
  assert.equal(find(press('F6', 'F6')), 'app.tool.razor');
  A.resetActionKeys();
  T.pickTool('select');
});
test("the app's keys are kept with a named set and come back with it", async () => {
  await registered();
  const S = await import('../src/sections/pro/pro-key-sets.ts');
  const boundTo = (id) => A.actionKeys().find((e) => e.id === id).shortcuts[0]?.keys;
  A.setActionKey('app.tool.razor', 'F6');
  A.setActionKey('app.playback.stop', '');
  S.keepKeys('Mine');
  A.resetActionKeys();
  A.setActionKey('app.tool.hand', 'F7');
  assert.equal(S.bringKeys('Mine'), true);
  assert.equal(boundTo('app.tool.razor'), 'F6');
  assert.equal(boundTo('app.playback.stop'), undefined);
  assert.equal(boundTo('app.tool.hand'), 'H');
  // A set nothing was kept for leaves the keys alone.
  assert.equal(S.bringKeys('Other'), false);
  assert.equal(S.bringKeys('constructor'), false);
  assert.equal(boundTo('app.tool.razor'), 'F6');
  S.dropKeys('Mine');
  assert.equal(S.bringKeys('Mine'), false);
  kept['cutline.action-key-sets'] = 'broken';
  assert.equal(S.bringKeys('Mine'), false);
  S.keepKeys('Mine');
  assert.equal(S.bringKeys('Mine'), true);
  kept['cutline.action-key-sets'] = '{"Mine":[1]}';
  assert.equal(S.bringKeys('Mine'), false);
  A.resetActionKeys();
});
test('the viewer can be set from the actions', async () => {
  await registered();
  const V = await import('../src/sections/pro/pro-viewer.ts');
  const M = await import('../src/sections/pro/pro-viewer-math.ts');
  const run = (id) => assert.equal(A.runAction(id), true, id);
  for (const [action, field] of [
    ['rulers', 'rulers'],
    ['lockGuides', 'locked'],
    ['safeMargins', 'safe'],
    ['checker', 'checker'],
  ]) {
    run('app.monitor.' + action);
    assert.equal(V.readViewer()[field], true, action);
    run('app.monitor.' + action);
    assert.equal(V.readViewer()[field], false, action);
  }
  V.setViewer({ guides: [{ axis: 'x', at: 4 }] });
  run('app.monitor.clearGuides');
  assert.deepEqual(V.readViewer().guides, []);
  for (const [id] of M.GRIDS) {
    run('app.monitor.grid.' + id);
    assert.equal(V.readViewer().grid, id);
  }
  // The switch brings back the grid that was there before.
  run('app.monitor.grid.golden');
  run('app.monitor.grid.toggle');
  assert.equal(V.readViewer().grid, 'none');
  run('app.monitor.grid.toggle');
  assert.equal(V.readViewer().grid, 'golden');
  for (const [id] of M.SHOWS) {
    run('app.monitor.show.' + id);
    assert.equal(V.readViewer().show, id);
  }
  for (const [id] of M.COMPARES) {
    run('app.monitor.compare.' + id);
    assert.equal(V.readViewer().compare, id);
  }
  for (const zoom of M.ZOOMS) {
    V.setViewer({ zoom: 'fit' });
    run(zoom === 1 ? 'app.monitor.zoomActual' : `app.monitor.zoom${Math.round(zoom * 100)}`);
    assert.equal(V.readViewer().zoom, zoom);
  }
  // Without a picture on show there is nothing to compare with.
  run('app.monitor.takeReference');
  const view = P.menuTree(A.actionCommands()).find((n) => n.label === 'View');
  const under = (name) => view.children.find((c) => c.label === name).children.length;
  assert.equal(under('Grid'), M.GRIDS.length + 1);
  assert.equal(under('Show'), M.SHOWS.length);
  assert.equal(under('Comparison'), M.COMPARES.length + 1);
});
