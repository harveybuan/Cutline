// The sums of the monitor's view: what is shown of the picture, how large, and the lines over it.
// Nothing here holds or changes the edit.
import type { Sequence } from './engine-types';

export type Show = 'picture' | 'alpha' | 'red' | 'green' | 'blue';
export type Quality = 'auto' | 'full' | 'half' | 'quarter' | 'eighth' | 'sixteenth';
export type Grid = 'none' | 'thirds' | 'cross' | 'golden' | 'diagonals';
export type Compare = 'off' | 'side' | 'vertical' | 'horizontal' | 'grade';
export type Guide = { axis: 'x' | 'y'; at: number };
export type Settings = {
  /** 'fit', or shown pixels for each pixel of the sequence. */
  zoom: 'fit' | number;
  /** The same for the Source monitor, for each pixel of the file. */
  sourceZoom: 'fit' | number;
  /** Drawing quality while playing. */
  quality: Quality;
  /** Drawing quality while the picture stands still. */
  paused: Quality;
  /** Things moved on the picture stick to its lines and the guides. */
  snap: boolean;
  show: Show;
  grid: Grid;
  compare: Compare;
  rulers: boolean;
  safe: boolean;
  checker: boolean;
  locked: boolean;
  /** The guides are kept but neither drawn nor caught at. */
  hidden: boolean;
  guides: Guide[];
};

export const ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8, 16];
export const SHOWS: [Show, string][] = [
  ['picture', 'Picture'],
  ['alpha', 'Alpha'],
  ['red', 'Red'],
  ['green', 'Green'],
  ['blue', 'Blue'],
];
export const QUALITIES: [Quality, string][] = [
  ['auto', 'Automatic'],
  ['full', 'Full'],
  ['half', 'Half'],
  ['quarter', 'Quarter'],
  ['eighth', 'Eighth'],
  ['sixteenth', 'Sixteenth'],
];
export const GRIDS: [Grid, string][] = [
  ['none', 'No grid'],
  ['thirds', 'Thirds'],
  ['cross', 'Cross'],
  ['golden', 'Golden ratio'],
  ['diagonals', 'Diagonals'],
];
export const COMPARES: [Compare, string][] = [
  ['off', 'Off'],
  ['side', 'Side by side'],
  ['vertical', 'Split left and right'],
  ['horizontal', 'Split top and bottom'],
  ['grade', 'Before and after the grade'],
];

export const DEFAULTS: Settings = {
  zoom: 'fit',
  sourceZoom: 'fit',
  quality: 'auto',
  paused: 'auto',
  snap: true,
  show: 'picture',
  grid: 'none',
  compare: 'off',
  rulers: false,
  safe: false,
  checker: false,
  locked: false,
  hidden: false,
  guides: [],
};

/** What was stored, as far as it makes sense. */
export function readSettings(text: string | null): Settings {
  let found: Record<string, unknown>;
  try {
    found = JSON.parse(text ?? '') ?? {};
  } catch {
    return DEFAULTS;
  }
  const one = <T>(value: unknown, options: [T, string][], other: T) =>
    options.some(([id]) => id === value) ? (value as T) : other;
  const flag = (value: unknown) => value === true;
  const zoom = (value: unknown) =>
    typeof value === 'number' && value > 0 && value <= 16 ? value : 'fit';
  return {
    zoom: zoom(found.zoom),
    sourceZoom: zoom(found.sourceZoom),
    quality: one(found.quality, QUALITIES, 'auto'),
    paused: one(found.paused, QUALITIES, 'auto'),
    snap: found.snap !== false,
    show: one(found.show, SHOWS, 'picture'),
    grid: one(found.grid, GRIDS, 'none'),
    // The reference picture is not kept, so a comparison starts off.
    compare: 'off',
    rulers: flag(found.rulers),
    safe: flag(found.safe),
    checker: flag(found.checker),
    locked: flag(found.locked),
    hidden: flag(found.hidden),
    guides: soundGuides(found.guides),
  };
}
const soundGuides = (value: unknown) =>
  (Array.isArray(value) ? (value as Guide[]) : []).filter(
    (g) => (g?.axis === 'x' || g?.axis === 'y') && Number.isFinite(g.at)
  );

/** A guide typed as a number. Undefined when it is not on the picture. */
export function newGuide(
  axis: Guide['axis'],
  text: string,
  size: { width: number; height: number }
): Guide | undefined {
  const at = text.trim() ? Math.round(Number(text)) : NaN;
  const most = axis === 'x' ? size.width : size.height;
  return at >= 0 && at <= most ? { axis, at } : undefined;
}

export type Template = { name: string; guides: Guide[] };
/** The saved guide sets, as far as they make sense. */
export function readTemplates(text: string | null): Template[] {
  try {
    const found: unknown = JSON.parse(text ?? '[]');
    return (Array.isArray(found) ? (found as Template[]) : [])
      .filter((t) => typeof t?.name === 'string' && t.name)
      .map((t) => ({ name: t.name, guides: soundGuides(t.guides) }));
  } catch {
    return [];
  }
}
/** The list with these guides under the name, which replaces an older set of that name. */
export function saveTemplate(list: Template[], name: string, guides: Guide[]) {
  const called = name.trim();
  if (!called || !guides.length) return list;
  return [...list.filter((t) => t.name !== called), { name: called, guides }];
}

const SQUARE = 8;
/**
 * The engine's pixels as they are to be shown. Their colour is already dimmed by how see-through
 * they are, so it can be laid over a background by adding.
 */
export function paint(data: Uint8ClampedArray, width: number, show: Show, checker: boolean) {
  if (show === 'picture' && !checker) return data;
  const out = new Uint8ClampedArray(data.length);
  const channel = { red: 0, green: 1, blue: 2, alpha: 3, picture: -1 }[show];
  for (let i = 0; i < data.length; i += 4) {
    if (channel >= 0) {
      out[i] = out[i + 1] = out[i + 2] = data[i + channel];
    } else {
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      const square = (Math.floor(x / SQUARE) + Math.floor(y / SQUARE)) % 2 ? 90 : 140;
      const behind = (square * (255 - data[i + 3])) / 255;
      out[i] = data[i] + behind;
      out[i + 1] = data[i + 1] + behind;
      out[i + 2] = data[i + 2] + behind;
    }
    out[i + 3] = 255;
  }
  return out;
}

/** The colour around a place, as red, green and blue from 0 to 255. */
export function average(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  size = 5
): [number, number, number] {
  const half = Math.floor(size / 2);
  const sum = [0, 0, 0];
  let count = 0;
  for (let row = Math.max(0, y - half); row <= Math.min(height - 1, y + half); row++)
    for (let col = Math.max(0, x - half); col <= Math.min(width - 1, x + half); col++) {
      const i = (row * width + col) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[i + c];
      count++;
    }
  return sum.map((n) => Math.round(n / (count || 1))) as [number, number, number];
}

/** Sequence pixels between ruler labels, with `zoom` shown pixels to each. */
export const rulerStep = (zoom: number, apart = 50) =>
  [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((n) => n * zoom >= apart) ?? 10000;

/** The magnification after a turn of the wheel. It may stay as small as "fit" is. */
export function wheelZoom(zoom: number, delta: number, fit: number) {
  const next = zoom * Math.exp(-Math.max(-50, Math.min(50, delta)) * 0.01);
  return Math.min(16, Math.max(Math.min(0.1, fit), next));
}

/** The part of the sequence size the engine should draw. `pixels` is what the screen shows of it. */
export function drawScale(quality: Quality, pixels: number, width: number, height: number) {
  if (quality !== 'auto')
    return { full: 1, half: 0.5, quarter: 0.25, eighth: 0.125, sixteenth: 0.0625 }[quality];
  // No more than the screen shows, and no more than playback can keep up with.
  return Math.min(1, pixels, 1280 / Math.max(width, height));
}

/** Each line as x1, y1, x2, y2. */
export function gridLines(grid: Grid, width: number, height: number): number[][] {
  const at = (parts: number[]) => [
    ...parts.map((p) => [width * p, 0, width * p, height]),
    ...parts.map((p) => [0, height * p, width, height * p]),
  ];
  if (grid === 'thirds') return at([1 / 3, 2 / 3]);
  if (grid === 'cross') return at([0.5]);
  if (grid === 'golden') return at([0.382, 0.618]);
  if (grid === 'diagonals')
    return [
      [0, 0, width, height],
      [width, 0, 0, height],
    ];
  return [];
}

/** Track Select Backward: everything up to this time, on all tracks or only one. */
export function backwardFrom(
  sequence: Pick<Sequence, 'video' | 'audio'>,
  time: number,
  track?: number
) {
  return [...sequence.video, ...sequence.audio]
    .filter((t) => !t.locked && (track === undefined || t.id === track))
    .flatMap((t) => t.items.filter((i) => i.start <= time).map((i) => i.clip));
}

/** The speed after J (-1) or L (1). Pressing again goes faster, up to eight times. */
export const shuttled = (speed: number, direction: -1 | 1) =>
  Math.sign(speed) === direction ? direction * Math.min(8, Math.abs(speed) * 2) : direction;

/** Where a loop starts and ends, in seconds. The marked end includes its own frame. */
export function loopSpan(
  start: number,
  end: number,
  markIn: number | null,
  markOut: number | null,
  fps: number
): [number, number] {
  const from = markIn ?? start;
  const to = markOut === null ? end : Math.min(end, markOut + 1 / fps);
  return to > from ? [from, to] : [start, end];
}
