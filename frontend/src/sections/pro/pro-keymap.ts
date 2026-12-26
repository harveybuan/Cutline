// The user's keyboard shortcuts, as `shortcuts.list` reports them. Pure, so Node can test it.
// The engine's command list only carries the default keys, so it is not used for them.
import type { Command } from './engine-types';
import type { KeyPress } from './pro-commands';

import { keyName, matches, parseShortcut } from './pro-commands';

export type Binding = { keys: string; panel: string | null };
export type Listed = {
  id: string;
  label: string;
  category: string;
  menu: string[];
  shortcuts: Binding[];
};

/** Keys that cannot belong to a command. One bound to them would never run alone. */
export const RESERVED: Record<string, string> = {
  'Cmd+Z': 'Undo',
  'Cmd+Shift+Z': 'Redo',
  'Cmd+C': 'Copy',
  'Cmd+X': 'Cut',
  'Cmd+V': 'Paste',
  'Cmd+Shift+P': 'Search commands',
};

export const appKeys = (entry: Listed) => entry.shortcuts.filter((b) => !b.panel);

export const byId = (list: Listed[]) => new Map(list.map((entry) => [entry.id, entry]));

/** The key to show beside a command. Commands that cannot be rebound keep their default. */
export function keyOf(command: Pick<Command, 'id' | 'shortcut'>, map: Map<string, Listed>) {
  const entry = map.get(command.id);
  if (!entry) return command.shortcut ?? '';
  const found = appKeys(entry)[0] ?? entry.shortcuts.find((b) => b.panel === 'Timeline');
  return found?.keys ?? '';
}

/** The command a key press runs. On the timeline its own keys come before the general ones. */
export function commandFor(
  press: KeyPress,
  commands: Command[],
  map: Map<string, Listed>,
  onTimeline: boolean,
  skip: Record<string, string> = {}
) {
  const usable = commands.filter((c) => !c.query && !skip[c.id]);
  const bound = (panel: string | null) =>
    usable.find((c) => {
      const entry = map.get(c.id);
      if (!entry) return !panel && Boolean(c.shortcut) && matches(press, c.shortcut!);
      return entry.shortcuts.some((b) => b.panel === panel && matches(press, b.keys));
    });
  return (onTimeline ? bound('Timeline') : undefined) ?? bound(null);
}

export type Modifiers = { meta: boolean; ctrl: boolean; alt: boolean; shift: boolean };
const join = (mods: Modifiers, key: string) =>
  [mods.meta && 'Cmd', mods.ctrl && 'Ctrl', mods.alt && 'Alt', mods.shift && 'Shift', key]
    .filter(Boolean)
    .join('+');

/** A key press written as a shortcut. Empty while only modifiers are held. */
export function recorded(press: KeyPress) {
  if (/^(Meta|Control|Alt|Shift|CapsLock|Dead|Process|Unidentified)$/.test(press.key))
    if (!/^(Key|Digit)/.test(press.code)) return '';
  const mods = {
    meta: press.metaKey,
    ctrl: press.ctrlKey,
    alt: press.altKey,
    shift: press.shiftKey,
  };
  return join(mods, keyName(press));
}

/** Who has these keys now, in the same panel. */
export const sameKeys = (a: string, b: string) =>
  JSON.stringify(parseShortcut(a)) === JSON.stringify(parseShortcut(b));
export const holders = (list: Listed[], keys: string, panel: string | null, except: string) => {
  const wanted = JSON.stringify(parseShortcut(keys));
  return list.filter(
    (entry) =>
      entry.id !== except &&
      entry.shortcuts.some(
        // On the timeline its own keys come first, so they are in the way of a general one.
        (b) =>
          (b.panel === panel || (!panel && b.panel === 'Timeline')) &&
          JSON.stringify(parseShortcut(b.keys)) === wanted
      )
  );
};

/** What each key does while these modifiers are held. */
export function taken(list: Listed[], mods: Modifiers) {
  const found = new Map<string, string[]>();
  const add = (keys: string, name: string) => {
    const k = parseShortcut(keys);
    if (k.meta !== mods.meta || k.ctrl !== mods.ctrl) return;
    if (k.alt !== mods.alt || k.shift !== mods.shift) return;
    const names = found.get(k.key) ?? [];
    if (!names.includes(name)) found.set(k.key, [...names, name]);
  };
  for (const [keys, name] of Object.entries(RESERVED)) add(keys, name);
  for (const entry of list)
    for (const b of entry.shortcuts)
      add(b.keys, b.panel ? `${entry.label} (${b.panel})` : entry.label);
  return found;
}

/** The drawn keyboard: key name, what is printed on it and how wide it is. */
type Cap = [string, string?, number?];
const row = (keys: string) => keys.split(' ').map((k): Cap => [k]);
export const ROWS: Cap[][] = [
  [['Escape', 'esc', 1.5], ...row('F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12'), ['Delete', '⌦', 1.5]],
  [...row('` 1 2 3 4 5 6 7 8 9 0 - ='), ['Backspace', '⌫', 2]],
  [['Tab', 'tab', 1.5], ...row('Q W E R T Y U I O P [ ]'), ['\\', '\\', 1.5]],
  [...row("A S D F G H J K L ; '"), ['Enter', 'return', 2]],
  [...row('Z X C V B N M , . /')],
  [
    ['Space', 'space', 6],
    ['Left', '←'],
    ['Up', '↑'],
    ['Down', '↓'],
    ['Right', '→'],
    ['Home'],
    ['End'],
  ],
];

export function search(list: Listed[], words: string) {
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((entry) => {
    const text = [entry.category, ...entry.menu, entry.label, ...entry.shortcuts.map((b) => b.keys)]
      .join(' ')
      .toLowerCase();
    return parts.every((p) => text.includes(p));
  });
}
