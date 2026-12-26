// The engine's preferences as the page needs them at once, such as while a key is pressed.
import { ask } from './engine';

type Values = Record<string, Record<string, unknown>>;
let values: Values = {};
const listeners = new Set<() => void>();
export const onPrefs = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
/** Read them again: when an edit is opened and after one was changed. */
export async function loadPrefs() {
  const reply = await ask<{ result: { values: Values } }>('run', {
    command: 'prefs.get',
    input: {},
  }).catch(() => undefined);
  if (!reply?.result?.values) return;
  values = reply.result.values;
  listeners.forEach((fn) => fn());
}
/** One preference by its full name. Until they are read, or when it is odd, `fallback` holds. */
export function pref(name: string, fallback: string): string;
export function pref(name: string, fallback: number): number;
export function pref(name: string, fallback: boolean): boolean;
export function pref(name: string, fallback: string | number | boolean) {
  const [group, key] = name.split('.');
  const found = values[group]?.[key];
  return typeof found === typeof fallback ? found : fallback;
}
