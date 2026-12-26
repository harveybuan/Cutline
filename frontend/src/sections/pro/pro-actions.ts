// What the app itself can do in the full editor, beside the engine's commands: showing, playing
// and panel work that never changes the edit. Listed here once, an action is in the menus, the
// search and the shortcuts window. No React and no engine calls, so Node can test it.
import type { Command } from './engine-types';
import type { Listed } from './pro-keymap';

export type Action = {
  /** Starts with `app.`, so it never meets a command of the engine. */
  id: `app.${string}`;
  label: string;
  /** Where it sits in the menus. Without one it is only in the search. */
  menu?: string[];
  /** Its key until the user chooses another, written like `Cmd+Alt+K`. */
  key?: string;
  /** The key works only there, so elsewhere it keeps its usual meaning. */
  panel?: 'Timeline';
  run: () => unknown;
};

const KEYS = 'cutline.action-keys';
const actions = new Map<string, Action>();
const listeners = new Set<() => void>();
/** The keys the user chose. An empty text means no key. */
let chosen: Record<string, string> | undefined;
let listed: Listed[] | undefined;

export function parseKeys(text: string | null): Record<string, string> {
  try {
    const value = JSON.parse(text ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string')
    );
  } catch {
    return {};
  }
}
const keys = () =>
  (chosen ??= parseKeys(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEYS)));
const changed = () => {
  listed = undefined;
  listeners.forEach((fn) => fn());
};

/** Call once where a file of the editor is loaded. The same id again replaces the action. */
export function defineActions(list: Action[]) {
  for (const action of list) actions.set(action.id, action);
  changed();
}
export const isAction = (id: string) => actions.has(id);
/** Runs an action. False when there is none by that name. */
export function runAction(id: string) {
  const action = actions.get(id);
  if (action) void action.run();
  return Boolean(action);
}
export const onActions = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const defaultActionKey = (id: string) => actions.get(id)?.key ?? null;
/** Give an action a key, or none with an empty text. */
export function setActionKey(id: string, key: string) {
  chosen = { ...keys(), [id]: key };
  if (key === (actions.get(id)?.key ?? '')) delete chosen[id];
  try {
    localStorage.setItem(KEYS, JSON.stringify(chosen));
  } catch {
    // Without storage the choice still holds until the app closes.
  }
  changed();
}
export function resetActionKeys() {
  chosen = {};
  try {
    localStorage.removeItem(KEYS);
  } catch {
    // As above.
  }
  changed();
}

/** As the engine lists its commands. */
export const actionCommands = (): Command[] =>
  [...actions.values()].map((a) => ({
    id: a.id,
    label: a.label,
    menu: a.menu ?? [],
    shortcut: a.key ?? null,
    params: '',
    query: false,
    blocked: null,
  }));
/** As the engine lists its shortcuts. The same list until something changes. */
export const actionKeys = (): Listed[] =>
  (listed ??= [...actions.values()].map((a) => {
    const key = keys()[a.id] ?? a.key;
    return {
      id: a.id,
      label: a.label,
      category: a.menu?.[0] ?? 'App',
      menu: a.menu ?? [],
      shortcuts: key ? [{ keys: key, panel: a.panel ?? null }] : [],
    };
  }));
