// What the timeline works out from the pointer: places, snapping, hits and which command a
// gesture becomes. Nothing here edits. Times are ticks.
import type { Track, Segment, Sequence, Transition } from './engine-types';

import { TICKS } from './engine-types';

export type Kind = 'caption' | 'video' | 'audio' | 'new' | 'auto';
export type Row = {
  kind: Kind;
  /** 0 is V1, A1 or C1. A 'new' row has the number the added track would get. */
  index: number;
  top: number;
  height: number;
  /** Missing for captions and the empty strips. */
  track?: Track;
  /** For a 'new' row, the kind of track it would add. */
  of?: 'video' | 'audio';
  /** For an 'auto' row, the audio track whose automation it shows. */
  strip?: Track;
};
export type Call = { command: string; input: Record<string, unknown> };
export type Ghost = { top: number; height: number; start: number; duration: number; note?: string };
export type Result = { ghosts: Ghost[]; call?: Call; snap?: number };

export const HEIGHTS = { caption: 26, video: 48, audio: 48, new: 18, auto: 44 };
export const MIDDLE = 6;

/** Captions on top, then video from the highest down to V1, then audio from A1 down. */
export function rowsOf(
  video: Track[],
  audio: Track[],
  captions: number,
  /** Tracks made taller or shorter, by track. */
  heights: Record<number, number> = {},
  /** Audio tracks that show their automation underneath. */
  auto: ReadonlySet<number> = new Set()
): Row[] {
  const rows: Row[] = [];
  let top = 0;
  const add = (row: Omit<Row, 'top' | 'height'>) => {
    const height = (row.track && heights[row.track.id]) || HEIGHTS[row.kind];
    rows.push({ ...row, top, height });
    top += height;
  };
  for (let index = captions - 1; index >= 0; index--) add({ kind: 'caption', index });
  add({ kind: 'new', of: 'video', index: video.length });
  for (let index = video.length - 1; index >= 0; index--)
    add({ kind: 'video', index, track: video[index] });
  top += MIDDLE;
  audio.forEach((track, index) => {
    add({ kind: 'audio', index, track });
    if (auto.has(track.id)) add({ kind: 'auto', index, strip: track });
  });
  add({ kind: 'new', of: 'audio', index: audio.length });
  return rows;
}
export const rowsHeight = (rows: Row[]) =>
  rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].height : 0;
export const rowAt = (rows: Row[], y: number) =>
  rows.find((r) => y >= r.top && y < r.top + r.height);

export const toPx = (time: number, scale: number) => (time / TICKS) * scale;
export const toTicks = (px: number, scale: number) => (px / scale) * TICKS;
export const frameOf = (rate: { num: number; den: number }) => (TICKS * rate.den) / rate.num;
export const quantize = (time: number, frame: number) => Math.round(time / frame) * frame || 0;

/** HH:MM:SS:FF, counted without dropped numbers. */
export function timecode(time: number, rate: { num: number; den: number }) {
  const base = Math.max(1, Math.round(rate.num / rate.den));
  const frames = Math.round(Math.abs(time) / frameOf(rate));
  const two = (n: number) => String(n).padStart(2, '0');
  const all = Math.floor(frames / base);
  return (
    (time < 0 ? '-' : '') +
    [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60, frames % base].map(two).join(':')
  );
}
/** Ticks between ruler labels, far enough apart to be read. */
export function rulerStep(scale: number, rate: { num: number; den: number }, apart = 90) {
  const frame = frameOf(rate);
  const frames = [1, 2, 5, 10].map((n) => n * frame).filter((t) => t < TICKS);
  const times = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].map((n) => n * TICKS);
  return (
    [...frames, ...times].find((t) => toPx(t, scale) >= apart) ??
    Math.ceil(apart / scale / 3600) * 3600 * TICKS
  );
}
/** The zoom slider runs from 0 to 1 and every step multiplies the scale by the same amount. */
export const scaleAt = (at: number, low: number, high: number) => low * (high / low) ** at;
export const sliderAt = (scale: number, low: number, high: number) =>
  high > low ? Math.min(1, Math.max(0, Math.log(scale / low) / Math.log(high / low))) : 0;

/** The part of a track's items, which are in order and never overlap, that touches a span. */
export function inView<T extends { start: number; duration: number }>(
  items: T[],
  from: number,
  to: number
): T[] {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (items[mid].start + items[mid].duration <= from) low = mid + 1;
    else high = mid;
  }
  let end = low;
  while (end < items.length && items[end].start < to) end++;
  return items.slice(low, end);
}

/** The nearest of the sorted points, if one is within reach. */
export function nearest(time: number, points: number[], reach: number) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (points[mid] < time) low = mid + 1;
    else high = mid;
  }
  let best: number | undefined;
  for (const point of [points[low - 1], points[low]])
    if (point !== undefined && Math.abs(point - time) <= reach) {
      if (best === undefined || Math.abs(point - time) < Math.abs(best - time)) best = point;
    }
  return best;
}
/** Move by a whole number of frames, or so that one of the edges lands on a point. */
export function snapDelta(
  delta: number,
  edges: number[],
  points: number[],
  reach: number,
  frame: number
): { delta: number; snap?: number } {
  let found: { delta: number; snap: number; off: number } | undefined;
  for (const edge of edges) {
    const point = nearest(edge + delta, points, reach);
    if (point === undefined) continue;
    const off = Math.abs(point - edge - delta);
    if (!found || off < found.off) found = { delta: point - edge, snap: point, off };
  }
  return found ? { delta: found.delta, snap: found.snap } : { delta: quantize(delta, frame) };
}
/**
 * What the selection tool does at an edge when it may also roll and ripple: right at a cut between
 * two clips it moves both sides, a little further one side with everything after it.
 */
export const edgeTool = (pixels: number, partner: boolean): 'roll' | 'ripple' =>
  partner && Math.abs(pixels) <= 3 ? 'roll' : 'ripple';
/** Where the lanes scroll to while the edit plays. Undefined leaves them. */
export function followScroll(
  mode: string,
  playhead: number,
  scroll: number,
  room: number
): number | undefined {
  if (mode === 'smoothScroll') return Math.max(0, playhead - room / 2);
  if (mode === 'pageScroll' && (playhead > scroll + room || playhead < scroll)) return playhead;
  return undefined;
}

/** What a drag can stick to. Clips that are being dragged are left out. */
export function snapPoints(sequence: Sequence, playhead: number, skip: Set<number>) {
  const points = [0, playhead];
  for (const track of [...sequence.video, ...sequence.audio])
    for (const item of track.items)
      if (!skip.has(item.clip)) points.push(item.start, item.start + item.duration);
  for (const marker of sequence.markers) points.push(marker.start, marker.start + marker.duration);
  return points.sort((a, b) => a - b);
}

export const allItems = (sequence: Sequence) =>
  [...sequence.video, ...sequence.audio].flatMap((t) => t.items);
/** These clips and the other halves of their links. */
export function withPartners(sequence: Sequence, clips: number[]) {
  const items = allItems(sequence);
  const chosen = new Set(clips);
  const links = new Set(
    items.filter((i) => chosen.has(i.clip) && i.link !== null).map((i) => i.link)
  );
  return items.filter((i) => chosen.has(i.clip) || links.has(i.link)).map((i) => i.clip);
}
/** Track Select Forward: everything from this time on, on all tracks or only one. */
export function forwardFrom(sequence: Sequence, time: number, track?: number) {
  return [...sequence.video, ...sequence.audio]
    .filter((t) => !t.locked && (track === undefined || t.id === track))
    .flatMap((t) => t.items.filter((i) => i.start + i.duration > time).map((i) => i.clip));
}
/** Clips a dragged rectangle touches. */
export function inRect(
  rows: Row[],
  from: number,
  to: number,
  top: number,
  bottom: number
): number[] {
  return rows.flatMap((row) =>
    row.track && !row.track.locked && row.top < bottom && row.top + row.height > top
      ? inView(row.track.items, from, to).map((i) => i.clip)
      : []
  );
}
/** Empty space before a clip can be selected. Space after the last one is not a gap. */
export function inGap(items: Segment[], time: number) {
  const next = items.find((i) => i.start + i.duration > time);
  return next !== undefined && next.start > time;
}
/** The two clips that share the cut at one edge of a clip. */
export function cutAt(items: Segment[], clip: Segment, edge: 'in' | 'out') {
  const other = items.find((i) =>
    edge === 'in' ? i.start + i.duration === clip.start : i.start === clip.start + clip.duration
  );
  if (!other) return undefined;
  return edge === 'in' ? { left: other, right: clip } : { left: clip, right: other };
}

export type MoveDrag = {
  clips: number[];
  grabbed: { kind: 'video' | 'audio'; index: number };
  linked: boolean;
};
const rowFor = (rows: Row[], kind: 'video' | 'audio', index: number) =>
  rows.find((r) => (r.kind === kind || (r.kind === 'new' && r.of === kind)) && r.index === index);
/** How many tracks up (video) or down (audio) the pointer is from where it grabbed. */
function shiftAt(rows: Row[], grabbed: MoveDrag['grabbed'], y: number) {
  const { kind, index } = grabbed;
  const fresh = rows.find((r) => r.kind === 'new' && r.of === kind);
  if (fresh && (kind === 'video' ? y < fresh.top + fresh.height : y >= fresh.top))
    return fresh.index - index;
  const row = rowAt(rows, y);
  return row?.kind === kind ? row.index - index : 0;
}
export function moveResult(
  sequence: Sequence,
  rows: Row[],
  drag: MoveDrag,
  at: { delta: number; y: number; copy: boolean; insert: boolean },
  snapping: { points: number[]; reach: number; frame: number }
): Result {
  const chosen = new Set(drag.clips);
  const partners = new Set(drag.linked ? withPartners(sequence, drag.clips) : drag.clips);
  const moving = (['video', 'audio'] as const).flatMap((kind) =>
    sequence[kind].flatMap((track, index) =>
      track.items
        .filter((i) => partners.has(i.clip) && !track.locked)
        .map((item) => ({ item, kind, index, track }))
    )
  );
  if (!moving.length) return { ghosts: [] };
  const first = Math.min(...moving.map((m) => m.item.start));
  const edges = moving.flatMap((m) => [m.item.start, m.item.start + m.item.duration]);
  let { delta, snap } = snapDelta(at.delta, edges, snapping.points, snapping.reach, snapping.frame);
  if (first + delta < 0) {
    delta = -first;
    snap = undefined;
  }
  // Only tracks of the kind that was grabbed change. Its sound or picture stays on its own.
  const listed = moving.filter((m) => chosen.has(m.item.clip));
  const own = listed.filter((m) => m.kind === drag.grabbed.kind).map((m) => m.index);
  const lowest = own.length ? Math.min(...own) : 0;
  const shift = Math.max(-lowest, shiftAt(rows, drag.grabbed, at.y));
  const count = sequence[drag.grabbed.kind].length;
  const target = (m: (typeof moving)[number]) =>
    m.kind === drag.grabbed.kind && chosen.has(m.item.clip)
      ? Math.min(count, m.index + shift)
      : m.index;
  const ghosts = moving.map((m) => {
    const row = rowFor(rows, m.kind, target(m));
    return {
      top: row?.top ?? 0,
      height: row?.height ?? 0,
      start: m.item.start + delta,
      duration: m.item.duration,
    };
  });
  if (!delta && !shift) return { ghosts: [] };
  const moves = listed.map((m) => ({
    clip: m.item.clip,
    track: sequence[m.kind][target(m)]?.id ?? 'new',
    time: m.item.start + delta,
  }));
  return {
    ghosts,
    snap,
    call: {
      command: 'timeline.move',
      input: { moves, insert: at.insert, copy: at.copy, linked: drag.linked },
    },
  };
}

export type EdgeDrag = {
  tool: 'trim' | 'ripple' | 'roll' | 'rate' | 'slip' | 'slide';
  clip: Segment;
  edge: 'in' | 'out';
  row: Row;
  linked: boolean;
};
/** Trim, ripple, roll, rate stretch, slip and slide: one clip, sideways only. */
export function edgeResult(
  drag: EdgeDrag,
  raw: number,
  rate: { num: number; den: number },
  snapping: { points: number[]; reach: number; frame: number }
): Result {
  const { clip, edge, row, linked, tool } = drag;
  const { points, reach, frame } = snapping;
  const end = clip.start + clip.duration;
  const box = (start: number, duration: number, note?: string) => ({
    top: row.top,
    height: row.height,
    start,
    duration,
    note,
  });
  const signed = (time: number) => (time > 0 ? '+' : '') + timecode(time, rate);
  if (tool === 'slip') {
    const delta = quantize(raw, frame);
    // Dragging right brings earlier picture into the clip. A reversed clip reads backwards.
    const media = Math.round((clip.reverse ? delta : -delta) * clip.speed) || 0;
    return {
      ghosts: [box(clip.start, clip.duration, signed(media))],
      call: delta
        ? { command: 'timeline.slip', input: { clip: clip.clip, delta: media } }
        : undefined,
    };
  }
  const moved = tool === 'slide' ? [clip.start, end] : [edge === 'in' ? clip.start : end];
  const snapped = snapDelta(raw, moved, points, reach, frame);
  const { snap } = snapped;
  let { delta } = snapped;
  if (tool === 'slide') {
    if (clip.start + delta < 0) delta = -clip.start;
    return {
      ghosts: [box(clip.start + delta, clip.duration, signed(delta))],
      snap,
      call: delta ? { command: 'timeline.slide', input: { clip: clip.clip, delta } } : undefined,
    };
  }
  // A clip keeps at least one frame. A roll may move further, and the engine stops it.
  const limit = clip.duration - frame;
  if (tool !== 'roll') delta = edge === 'in' ? Math.min(delta, limit) : Math.max(delta, -limit);
  if (edge === 'in' && clip.start + delta < 0) delta = -clip.start;
  delta = Math.round(delta);
  if (tool === 'roll') {
    const at = (edge === 'in' ? clip.start : end) + delta;
    return { ghosts: [box(at, 0, signed(delta))], snap };
  }
  const start = edge === 'in' ? clip.start + delta : clip.start;
  const duration = edge === 'in' ? clip.duration - delta : clip.duration + delta;
  const note =
    tool === 'rate'
      ? Math.round((clip.speed * clip.duration * 100) / duration) + '%'
      : signed(delta);
  const input = { clip: clip.clip, edge, delta, linked };
  return {
    ghosts: [box(start, duration, note)],
    snap,
    call: delta
      ? tool === 'rate'
        ? { command: 'timeline.rateStretch', input }
        : {
            command: 'timeline.trim',
            input: { ...input, mode: tool === 'ripple' ? 'ripple' : 'regular' },
          }
      : undefined,
  };
}
export function rollResult(
  drag: EdgeDrag,
  cut: { left: Segment; right: Segment },
  raw: number,
  rate: { num: number; den: number },
  snapping: { points: number[]; reach: number; frame: number }
): Result {
  const { delta, snap } = snapDelta(
    raw,
    [cut.right.start],
    snapping.points,
    snapping.reach,
    snapping.frame
  );
  const moved = Math.round(delta);
  return {
    ghosts: [
      {
        top: drag.row.top,
        height: drag.row.height,
        start: cut.right.start + moved,
        duration: 0,
        note: (moved > 0 ? '+' : '') + timecode(moved, rate),
      },
    ],
    snap,
    call: moved
      ? {
          command: 'timeline.roll',
          input: { left: cut.left.clip, right: cut.right.clip, delta: moved },
        }
      : undefined,
  };
}
export function transitionResult(
  transition: Transition,
  part: 'body' | 'in' | 'out',
  row: Row,
  raw: number,
  frame: number
): Result {
  let delta = Math.round(quantize(raw, frame));
  const { start, duration } = transition;
  if (part === 'in') delta = Math.min(delta, duration - frame);
  if (part === 'out') delta = Math.max(delta, frame - duration);
  if (part !== 'out') delta = Math.max(delta, -start);
  const next = {
    start: part === 'out' ? start : start + delta,
    duration: part === 'body' ? duration : part === 'in' ? duration - delta : duration + delta,
  };
  return {
    ghosts: [{ top: row.top, height: row.height, ...next }],
    call: delta
      ? { command: 'sequence.setTransition', input: { transition: transition.id, ...next } }
      : undefined,
  };
}
export const razorCall = (time: number, clip: number, allTracks: boolean): Call => ({
  command: 'timeline.razor',
  input: allTracks ? { time } : { time, clip },
});

/** What a drop from the bin or the effects list does. */
export function dropCall(
  drop:
    | {
        type: 'item';
        item: number;
        /** Several files are placed one after another. */
        files?: number[];
        /** The marked part of a file and which of its streams, from the Source monitor. */
        part?: { sourceIn: number; duration: number; video: boolean; audio: boolean };
      }
    | { type: 'effect'; id: string; kind: string; clip?: Segment }
    | { type: 'template'; id: string },
  row: Row | undefined,
  time: number,
  insert: boolean
): Call | undefined {
  if (drop.type === 'item') {
    const track = row?.kind === 'new' ? (row.of === 'video' ? 'new' : undefined) : row?.track?.id;
    if (track === undefined || !drop.item) return undefined;
    const what =
      drop.files && drop.files.length > 1
        ? { items: drop.files }
        : { item: drop.item, ...drop.part };
    return { command: 'timeline.place', input: { ...what, track, time, insert } };
  }
  if (drop.type === 'template')
    return row?.kind === 'video' || (row?.kind === 'new' && row.of === 'video')
      ? {
          command: 'graphics.template.apply',
          input: { template: drop.id, time, ...(row.kind === 'video' && { track: row.index }) },
        }
      : undefined;
  const { clip, id, kind } = drop;
  if (!clip) return undefined;
  if (kind === 'VideoTransition' || kind === 'AudioTransition')
    return {
      command: 'sequence.apply' + kind,
      input: {
        clip: clip.clip,
        effect: id,
        edge: time - clip.start <= clip.start + clip.duration - time ? 'in' : 'out',
      },
    };
  return { command: 'effects.apply', input: { clips: [clip.clip], effect: id } };
}

const BUILT_IN = new Set([
  'motion',
  'opacity',
  'volume',
  'channel_volume',
  'panner',
  'time_remapping',
  'time_remap',
]);
export const hasEffects = (clip: Segment) => clip.effects.some((e) => !BUILT_IN.has(e.effect));

/** The loudest the file gets under each pixel of a clip, from 0 to 1. */
export function columnsOf(
  graph: { perSecond: number; peaks: Uint8Array },
  clip: { sourceIn: number; duration: number; speed: number; reverse: boolean },
  from: number,
  count: number,
  scale: number
) {
  const speed = Math.abs(clip.speed);
  const first = clip.sourceIn / TICKS;
  const last = first + (clip.duration / TICKS) * speed;
  const media = (px: number) =>
    clip.reverse ? last - (px / scale) * speed : first + (px / scale) * speed;
  const columns = new Array<number>(count);
  for (let x = 0; x < count; x++) {
    const a = media(from + x) * graph.perSecond;
    const b = media(from + x + 1) * graph.perSecond;
    const low = Math.max(0, Math.floor(Math.min(a, b) + 1e-6));
    const high = Math.min(graph.peaks.length, Math.max(low + 1, Math.ceil(Math.max(a, b) - 1e-6)));
    let top = 0;
    for (let i = low; i < high; i++) top = Math.max(top, graph.peaks[i]);
    columns[x] = top / 255;
  }
  return columns;
}
