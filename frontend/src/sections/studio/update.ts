// Newer versions, as the page knows them. The host asks GitHub, downloads and replaces the app;
// the page says when it has nothing to lose, and holds what the user chose.
import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';

import { atWork, freeze } from './freeze';
import { call, desktop, errorText } from './studio-api';

export type Answer = {
  Version: string;
  Newer: string | null;
  Notes: string | null;
  /** Why this copy cannot replace itself. */
  Off: string | null;
};
type Choices = {
  /** Look for a newer version once a day. */
  auto: boolean;
  /** The version the user put off. */
  later: string;
};
type State = Choices & {
  answer?: Answer;
  asking: boolean;
  /** Why the last thing the user asked for did not work. */
  failed: string;
  stage: 'idle' | 'downloading' | 'installing';
  /** Of the download, out of 100. Zero while the size is not known. */
  percent: number;
};
const KEY = 'cutline.update';

export function readChoices(raw: string | null): Choices {
  let found: Partial<Record<keyof Choices, unknown>> = {};
  try {
    found = JSON.parse(raw ?? '{}') ?? {};
  } catch {
    // Damaged storage: start over.
  }
  return { auto: found.auto !== false, later: typeof found.later === 'string' ? found.later : '' };
}
let state: State = {
  ...readChoices(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)),
  asking: false,
  failed: '',
  stage: 'idle',
  percent: 0,
};
const listeners = new Set<() => void>();
const set = (change: Partial<State>) => {
  state = { ...state, ...change };
  listeners.forEach((fn) => fn());
};
export const read = () => state;
export const useUpdate = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    read,
    read
  );
export function choose(change: Partial<Choices>) {
  set(change);
  const { auto, later } = state;
  try {
    localStorage.setItem(KEY, JSON.stringify({ auto, later }));
  } catch {
    // Without storage the choice still holds until the app closes.
  }
}
/** The version to tell the user about, if any. */
export const noticed = ({ answer, auto, later }: Pick<State, 'answer' | 'auto' | 'later'>) =>
  auto && answer?.Newer && answer.Newer !== later ? answer.Newer : null;

/** Ask whether there is a newer version. On its own the app says nothing when that fails. */
export async function check(manual: boolean) {
  if (!manual && !state.auto) return;
  if (manual) set({ asking: true, failed: '' });
  try {
    set({ answer: await call<Answer>('update_check', { manual }) });
  } catch (e) {
    if (manual) set({ failed: errorText(e) });
  } finally {
    if (manual) set({ asking: false });
  }
}
/** Some seconds after the start, then every hour. The host asks GitHub about once a day. */
export function watch() {
  if (!desktop()) return () => {};
  const first = setTimeout(() => void check(false), 8000);
  const again = setInterval(() => void check(false), 3_600_000);
  return () => {
    clearTimeout(first);
    clearInterval(again);
  };
}

/** What the page would lose if the app were started again now. */
export type Facts = {
  /** As the top bar says it. */
  saved: string;
  busy: string;
  /** A live stream is being recorded. */
  recording: boolean;
  /** Clips of it being saved. */
  clips: number;
  /** Exports that wait in the queue or run. */
  exports: boolean;
  /** The microphone is on, or about to be. */
  taking: boolean;
  /** A project whose last save failed, whatever the top bar says. */
  unsaved?: boolean;
};
export function pageRefusal(facts: Facts & { working?: boolean }): string | null {
  if (facts.unsaved)
    return 'A change to a project could not be saved. Open that project and save it before you update.';
  if (facts.saved === 'Save failed')
    return 'The project could not be saved. Save it before you update.';
  if (facts.saved !== 'Saved on Mac' && facts.saved !== 'Local project')
    return 'Your last change is still being saved. Try again in a moment.';
  if (facts.recording) return 'A live stream is being recorded. Stop the recording first.';
  if (facts.clips) return 'A clip is being saved. Install the update when it is done.';
  if (facts.exports)
    return 'Exports are waiting or running. Install the update when they are done.';
  if (facts.taking) return 'A voice-over is being recorded. Stop it first.';
  if (facts.busy)
    return `Cutline is still busy: ${facts.busy}. Install the update when that is done.`;
  if (facts.working) return 'An agent or an export is still being prepared. Try again in a moment.';
  return null;
}

/** Attempts are numbered, here and in the host. A reloaded page does not use a number again. */
let numbered = Date.now();
/** The one under way, or none, and whether the host is installing it. */
let current = 0;
let installing = false;

/** Download the newer version and replace this one. Nothing happens without this call. */
export async function install(facts: () => Promise<Facts>) {
  const version = state.answer?.Newer;
  if (!version || state.stage !== 'idle') return;
  const attempt = ++numbered;
  current = attempt;
  installing = false;
  set({ stage: 'downloading', failed: '', percent: 0 });
  // Cancelled, or another attempt has begun: then this one touches nothing any more.
  const stale = () => current !== attempt;
  const heard = [
    listen<[number, number]>('update-progress', ({ payload: [done, total] }) => {
      if (!stale()) set({ percent: total ? Math.floor((100 * done) / total) : 0 });
    }),
    listen('update-replacing', () => {
      if (!stale()) set({ stage: 'installing' });
    }),
  ];
  const ready = async () => {
    const why = pageRefusal({ ...(await facts()), working: atWork() });
    if (why) throw Error(why);
  };
  try {
    await ready();
    if (stale()) return;
    await call('update_download', { version, attempt });
    if (stale()) return;
    // From here on the page starts nothing. Then the last changes are written down and it looks
    // once more, because much can have happened during a download.
    freeze(true);
    await ready();
    if (stale()) return;
    installing = true;
    await call('update_install', { attempt });
    // The app starts again by itself, so the page stays as it is.
    set({ stage: 'installing' });
  } catch (e) {
    if (stale()) return;
    current = 0;
    freeze(false);
    const why = errorText(e);
    set({ stage: 'idle', failed: why === 'Cancelled' ? '' : why });
  } finally {
    heard.forEach((one) => void one.then((stop) => stop()).catch(() => {}));
  }
}
/** Counts in every step until the host has begun to replace the app. */
export function cancel() {
  const attempt = current;
  if (!attempt || state.stage !== 'downloading') return;
  void call('update_cancel', { attempt }).catch(() => {});
  // While the host installs only it knows whether this came in time, and its answer says so.
  if (installing) return;
  current = 0;
  freeze(false);
  set({ stage: 'idle', percent: 0 });
}
