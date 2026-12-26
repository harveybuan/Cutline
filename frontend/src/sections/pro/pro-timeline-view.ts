// How the timeline is shown: the display switches and the track heights, both remembered, and
// the requests to move or zoom the view. No React and no engine calls, so Node can test it.
import { HEIGHT, trackHeight } from './pro-timeline-layout';

export type Switches = {
  thumbnails: boolean;
  waveforms: boolean;
  videoNames: boolean;
  audioNames: boolean;
  /** Draw quiet files taller, by at most 12 dB. */
  boostQuiet: boolean;
  /** Draw loudness in decibels, -48 to 0, and not as it is. */
  dynamic: boolean;
};
export type Kind = 'video' | 'audio';
export type Heights = {
  video: number;
  audio: number;
  /** Tracks dragged to a height of their own, by track. Not remembered. */
  own: Record<number, { kind: Kind; height: number }>;
};
export type View = { switches: Switches; heights: Heights };

export const DEFAULTS: Switches = {
  thumbnails: true,
  waveforms: true,
  videoNames: true,
  audioNames: true,
  boostQuiet: false,
  dynamic: true,
};
export const BASE = 48;
export const STEP = 12;
const EXPANDED = 120;
const STORE = 'cutline.timeline-view';

/** What was saved, with anything wrong or missing replaced by the first setting. */
export function parseView(text: string | null): View {
  let saved: Record<string, unknown> = {};
  try {
    const value = JSON.parse(text ?? '{}');
    if (value && typeof value === 'object') saved = value;
  } catch {
    // The first settings.
  }
  const switches = { ...DEFAULTS };
  for (const name of Object.keys(DEFAULTS) as (keyof Switches)[]) {
    const value = saved[name];
    if (typeof value === 'boolean') switches[name] = value;
  }
  const height = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? trackHeight(value) : BASE;
  return {
    switches,
    heights: { video: height(saved.video), audio: height(saved.audio), own: {} },
  };
}

let view: View | undefined;
const listeners = new Set<() => void>();
/** The heights from before all tracks were made tall or small. */
let before: Heights | undefined;

export const readView = () =>
  (view ??= parseView(typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE)));
export const onView = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function put(next: View) {
  view = next;
  try {
    const { video, audio } = next.heights;
    localStorage.setItem(STORE, JSON.stringify({ ...next.switches, video, audio }));
  } catch {
    // Without storage the choice still holds until the app closes.
  }
  listeners.forEach((fn) => fn());
}

export function flip(name: keyof Switches) {
  const now = readView();
  put({ ...now, switches: { ...now.switches, [name]: !now.switches[name] } });
}
const setHeights = (heights: Heights) => put({ ...readView(), heights });

/** One track dragged by its edge. */
export function setOwnHeight(track: number, kind: Kind, height: number) {
  const { heights } = readView();
  setHeights({
    ...heights,
    own: { ...heights.own, [track]: { kind, height: trackHeight(height) } },
  });
}
/** All tracks of one kind a step taller (1) or shorter (-1). */
export function stepHeight(kind: Kind, direction: 1 | -1) {
  const { heights } = readView();
  const own = Object.fromEntries(Object.entries(heights.own).filter(([, t]) => t.kind !== kind));
  setHeights({ ...heights, own, [kind]: trackHeight(heights[kind] + STEP * direction) });
}
/** All tracks tall or all small. Asking again brings the earlier heights back. */
export function allHeights(expand: boolean) {
  const { heights } = readView();
  const target = expand ? EXPANDED : HEIGHT.low;
  const there =
    heights.video === target && heights.audio === target && !Object.keys(heights.own).length;
  const next = there && before ? before : { video: target, audio: target, own: {} };
  before = there ? undefined : heights;
  setHeights(next);
}
/** The height of every track by id, as the rows want it. */
export const heightsFor = (heights: Heights, video: number[], audio: number[]) =>
  Object.fromEntries(
    [
      ...video.map((id) => [id, 'video'] as const),
      ...audio.map((id) => [id, 'audio'] as const),
    ].map(([id, kind]) => [id, heights.own[id]?.height ?? heights[kind]])
  ) as Record<number, number>;

export type Move = 'zoomIn' | 'zoomOut' | 'fit' | 'nextScreen' | 'previousScreen';
const movers = new Set<(move: Move) => void>();
/** The open timeline listens here. */
export const onMove = (fn: (move: Move) => void) => {
  movers.add(fn);
  return () => {
    movers.delete(fn);
  };
};
export const sendMove = (move: Move) => movers.forEach((fn) => fn(move));
