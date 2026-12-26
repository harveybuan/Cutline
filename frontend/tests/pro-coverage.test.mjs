// Where every command of the full editor is found. fixtures/interface.json names one of the app's
// actions, a command of the engine, a panel that does it, or why it is left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
import { readFileSync, readdirSync } from 'node:fs';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const read = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const folder = new URL('../src/sections/pro/', import.meta.url);
for (const name of readdirSync(folder)) {
  const file = new URL(name, folder);
  if (name.endsWith('.ts') && readFileSync(file, 'utf8').includes('defineActions('))
    await import(file);
}
const { actionKeys } = await import('../src/sections/pro/pro-actions.ts');

test('every command of the interface has its place or a reason', () => {
  const actions = new Set(actionKeys().map((a) => a.id));
  const commands = new Set(read('commands').map((c) => c.id));
  for (const [id, { here }] of Object.entries(read('interface'))) {
    const [, kind, rest] = /^(app\.|engine |panel: |not: )(.+)$/.exec(here) ?? [];
    assert.ok(rest, `${id}: ${here}`);
    if (kind === 'app.') assert.ok(actions.has(here), `${id}: ${here}`);
    if (kind === 'engine ') assert.ok(commands.has(rest), `${id}: ${here}`);
  }
});

test('every setting has its place or a reason', async () => {
  const { SECTIONS } = await import('../src/sections/pro/pro-settings-list.ts');
  const { USUAL } = await import('../src/ui/appearance.ts');
  const offered = new Set(SECTIONS.flatMap((s) => s.lines.map(([key]) => key)));
  for (const [key, { here }] of Object.entries(read('settings'))) {
    const [, kind, rest] = /^(settings|app: |panel: |not: )(.*)$/.exec(here) ?? [];
    assert.ok(kind, `${key}: ${here}`);
    if (kind === 'settings') assert.ok(offered.has(key), key);
    else assert.ok(rest, key);
    if (kind === 'app: ') assert.ok(Object.hasOwn(USUAL, rest), `${key}: ${rest}`);
  }
});
