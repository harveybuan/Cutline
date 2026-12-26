// How the whole app looks: its language, its shades and its size. Kept on this Mac only.
import type { Words } from './words/say';
import type { Language } from './languages';

import { useSyncExternalStore } from 'react';

import { setWords } from './words/say';
import { LANGUAGES } from './languages';

/** `auto` follows macOS between the darkest and the light one. */
export const LOOKS = ['darkest', 'dark', 'light', 'auto'] as const;
export type LookName = (typeof LOOKS)[number];
export const LOOK_NAMES: Record<LookName, string> = {
  darkest: 'Darkest',
  dark: 'Dark',
  light: 'Light',
  auto: 'Like macOS',
};
export const ZOOMS = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
/** The colour of what is chosen or switched on. */
export const ACCENTS = ['mint', 'blue', 'violet', 'amber', 'coral'] as const;
export type Accent = (typeof ACCENTS)[number];
export const ACCENT_NAMES: Record<Accent, string> = {
  mint: 'Mint',
  blue: 'Blue',
  violet: 'Violet',
  amber: 'Amber',
  coral: 'Coral',
};
/** What is open when the app was started. */
export const STARTS = ['last', 'list', 'new'] as const;
export type Start = (typeof STARTS)[number];
export const START_NAMES: Record<Start, string> = {
  last: 'The project from last time',
  list: 'The list of projects',
  new: 'A new project',
};
export type Appearance = {
  language: Language;
  look: LookName;
  zoom: number;
  accent: Accent;
  /** Stronger text and lines. */
  contrast: boolean;
  /** Menus and windows move when they open. */
  motion: boolean;
  /** Names of buttons while the pointer rests on them. */
  tips: boolean;
  start: Start;
};

const KEY = 'cutline.appearance';
export const USUAL: Appearance = {
  language: 'en',
  look: 'darkest',
  zoom: 1,
  accent: 'mint',
  contrast: false,
  motion: true,
  tips: true,
  start: 'last',
};

/** Anything odd in storage falls back. */
export function readAppearance(raw: string | null): Appearance {
  let found: Partial<Record<keyof Appearance, unknown>> = {};
  try {
    found = JSON.parse(raw ?? '{}') ?? {};
  } catch {
    // Damaged storage: start over.
  }
  const flag = (key: 'contrast' | 'motion' | 'tips') =>
    typeof found[key] === 'boolean' ? found[key] : USUAL[key];
  return {
    language: LANGUAGES.find(([code]) => code === found.language)?.[0] ?? USUAL.language,
    look: LOOKS.find((l) => l === found.look) ?? USUAL.look,
    zoom: ZOOMS.find((z) => z === found.zoom) ?? USUAL.zoom,
    accent: ACCENTS.find((a) => a === found.accent) ?? USUAL.accent,
    contrast: flag('contrast'),
    motion: flag('motion'),
    tips: flag('tips'),
    start: STARTS.find((s) => s === found.start) ?? USUAL.start,
  };
}
export const nextZoom = (zoom: number, by: 1 | -1) =>
  ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(zoom) + by))] ?? 1;
export const nextLook = (look: LookName) => LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length];

let now = USUAL;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const appearance = () => now;
export const useAppearance = () => useSyncExternalStore(subscribe, appearance, () => USUAL);

/** Sets the size of the page. The app puts its own way of doing it here. */
let resize: (zoom: number) => unknown = () => {};
export const onZoom = (fn: typeof resize) => {
  resize = fn;
};

const load = async (language: Language): Promise<Words | undefined> =>
  language === 'en' ? undefined : (await import(`./words/${language}.json`)).default;

async function apply(change: Partial<Appearance>, keep: boolean) {
  const wanted = { ...now, ...change };
  if (wanted.language !== now.language) {
    setWords(await load(wanted.language));
    document.documentElement.lang = wanted.language;
  }
  if (wanted.zoom !== now.zoom) await resize(wanted.zoom);
  now = wanted;
  if (keep)
    try {
      localStorage.setItem(KEY, JSON.stringify(now));
    } catch {
      // Without storage the choice still holds until the app closes.
    }
  listeners.forEach((fn) => fn());
}
let line: Promise<unknown> = Promise.resolve();
/** One change after the other, so none is lost while the words of a language are read. */
export function setAppearance(change: Partial<Appearance>, keep = true): Promise<void> {
  const done = line.then(() => apply(change, keep));
  line = done.catch(() => {});
  return done;
}
/** What was chosen last time. */
export const restoreAppearance = () =>
  setAppearance(readAppearance(localStorage.getItem(KEY)), false).catch(() => {});
