// Layouts of the full editor: which panels are open and how big they are. Pure, so Node can test
// it. Layouts are kept in this browser's storage only.
import type { Arrangement } from './pro-panels';

import { PANELS, SELDOM, tidyClosed, tidyGroups } from './pro-panels';

export type Layout = Arrangement & {
  /** Pixels. 0 lets the window decide. */
  leftWidth: number;
  rightWidth: number;
  timeline: number;
};
export type Stored = { current: Layout; name: string; saved: Record<string, Layout> };

const make = (
  left: string,
  right: string,
  leftWidth = 0,
  rightWidth = 0,
  timeline = 0,
  stage = 'edit',
  closed: string[] = SELDOM
): Layout => ({
  left,
  right,
  stage,
  groups: tidyGroups(undefined),
  closed,
  leftWidth,
  rightWidth,
  timeline,
});
// A column with nothing open is not shown, which gives the pictures its room.
const NO_RIGHT: string[] = PANELS.filter((p) => p.home === 'right' || SELDOM.includes(p.id)).map(
  (p) => p.id
);

export const BUILT_IN: Record<string, Layout> = {
  Editing: make('media', 'controls'),
  Colour: make(
    'media',
    'color',
    230,
    420,
    260,
    'edit',
    SELDOM.filter((id) => id !== 'reference')
  ),
  Effects: make('effects', 'controls', 300, 380),
  Sound: make('media', 'mixer', 230, 460, 420),
  Text: make('text', 'controls', 400, 300),
  Script: make('script', 'controls', 520, 300, 260, 'source'),
  'Vertical video': make('media', 'controls', 260, 340, 300),
  Assembly: make('media', 'controls', 480, 0, 300, 'source', NO_RIGHT),
  Review: make('markers', 'controls', 280, 0, 220, 'edit', NO_RIGHT),
  Learning: make(
    'learn',
    'controls',
    360,
    300,
    0,
    'edit',
    SELDOM.filter((id) => id !== 'learn')
  ),
  'All panels': make('media', 'controls', 440, 420, 0, 'edit', []),
};

export const LIMITS = {
  leftWidth: [200, 640],
  rightWidth: [240, 640],
  timeline: [180, 720],
} as const;
export type Size = keyof typeof LIMITS;

export const clamp = (size: Size, value: number) =>
  value ? Math.round(Math.min(LIMITS[size][1], Math.max(LIMITS[size][0], value))) : 0;

const mentioned = (groups: unknown, id: string) => JSON.stringify(groups).includes(`"${id}"`);

/** A layout read from storage may be old or damaged. Anything odd falls back. */
export function clean(found: unknown, fallback: Layout = BUILT_IN.Editing): Layout {
  const from = (found ?? {}) as Partial<Record<keyof Layout, unknown>>;
  const text = (key: 'left' | 'right' | 'stage') =>
    typeof from[key] === 'string' && from[key] ? (from[key] as string) : fallback[key];
  const size = (key: Size) =>
    typeof from[key] === 'number' && Number.isFinite(from[key])
      ? clamp(key, from[key] as number)
      : fallback[key];
  return {
    left: text('left'),
    right: text('right'),
    stage: text('stage'),
    groups: tidyGroups(from.groups ?? fallback.groups),
    closed: [
      ...tidyClosed(from.closed ?? fallback.closed),
      // A layout from before a panel was there does not open it.
      ...(from.groups ? SELDOM.filter((id) => !mentioned(from.groups, id)) : []),
    ].filter((id, i, all) => all.indexOf(id) === i),
    leftWidth: size('leftWidth'),
    rightWidth: size('rightWidth'),
    timeline: size('timeline'),
  };
}

export function load(raw: string | null): Stored {
  let found: Partial<Stored> = {};
  try {
    found = (JSON.parse(raw ?? '{}') ?? {}) as Partial<Stored>;
  } catch {
    // Damaged storage: start over.
  }
  const saved = Object.fromEntries(
    Object.entries(found.saved ?? {}).map(([name, layout]) => [name, clean(layout)])
  );
  return {
    current: clean(found.current),
    name: typeof found.name === 'string' ? found.name : 'Editing',
    saved,
  };
}

/** The layout as it was chosen, to go back to. */
export const original = (stored: Stored) =>
  stored.saved[stored.name] ?? BUILT_IN[stored.name] ?? BUILT_IN.Editing;

export const choose = (stored: Stored, name: string): Stored => {
  const next = { ...stored, name };
  return { ...next, current: { ...original(next) } };
};

export function saveAs(stored: Stored, name: string): Stored {
  const wanted = name.trim();
  // The built-in names stay what they are.
  if (!wanted || BUILT_IN[wanted]) return stored;
  return { ...stored, name: wanted, saved: { ...stored.saved, [wanted]: { ...stored.current } } };
}

export function remove(stored: Stored, name: string): Stored {
  const saved = { ...stored.saved };
  delete saved[name];
  return { ...stored, saved, name: stored.name === name ? 'Editing' : stored.name };
}
