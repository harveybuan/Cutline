// The sums of the monitors' time ruler: the In and Out handles, the part of the clip the ruler
// shows and how far apart its labels are.

export type Range = { start: number; end: number };
export type Edge = 'in' | 'out' | 'move';
/** The part of the whole length the ruler shows, both from 0 to 1. */
export type View = [number, number];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Ticks in one frame. A whole number for every usual rate. */
export const frameTicks = (fps: number, ticks: number) => Math.round(ticks / fps);

/**
 * Trim one end of the marked part or move both, on the frame grid, inside the file and at least
 * one frame long. `end` is after the last frame. Undefined when the range makes no sense.
 */
export function adjustRange(
  bounds: Range,
  range: Range,
  frame: number,
  edge: Edge,
  delta: number
): Range | undefined {
  const { start: low, end: high } = bounds;
  const { start, end } = range;
  if (!(frame > 0 && high > low && end > start && start >= low && end <= high)) return undefined;
  const floor = (t: number) => Math.floor(t / frame) * frame;
  const nearest = (t: number) => Math.round(t / frame) * frame;
  if (edge === 'in') {
    const most = Math.max(low, floor(end - Math.min(frame, high - low)));
    return { start: clamp(nearest(clamp(start + delta, low, most)), low, most), end };
  }
  if (edge === 'out') {
    const last = floor(Math.max(low, high - frame));
    if (start > last) return undefined;
    const out = clamp(nearest(clamp(end - frame + delta, start, last)), start, last);
    return { start, end: Math.min(high, out + frame) };
  }
  const least = -floor(start - low);
  const most = floor(high - end);
  if (least > most) return undefined;
  const by = clamp(nearest(clamp(delta, least, most)), least, most);
  return { start: start + by, end: end + by };
}

/** `project.setMarks` for what was dragged. The mark out is the last frame itself. */
export const marksInput = (item: number, range: Range, edge: Edge, frame: number) => ({
  item,
  ...(edge !== 'out' && { in: range.start }),
  ...(edge !== 'in' && { out: Math.max(range.start, range.end - frame) }),
});

/** Drag an end of the zoom bar's thumb, or all of it. `least` is the shortest part allowed. */
export function zoomView(
  [a, b]: View,
  edge: 'start' | 'end' | 'move',
  delta: number,
  least: number
): View {
  if (least >= 1) return [0, 1];
  if (edge === 'start') return [clamp(a + delta, 0, b - least), b];
  if (edge === 'end') return [a, clamp(b + delta, a + least, 1)];
  const by = clamp(delta, -a, 1 - b);
  return [a + by, b + by];
}

/** Turn the page when the playhead has left the part shown. */
export function followView(view: View, at: number): View {
  const [a, b] = view;
  if (at >= a && at <= b) return view;
  const from = clamp(at, 0, 1 - (b - a));
  return [from, from + (b - a)];
}

/** Seconds between labels, so that they are at least `apart` pixels from each other. */
export const tickStep = (span: number, width: number, apart = 60) =>
  [0.04, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800].find(
    (step) => (step / span) * width >= apart
  ) ?? 3600;
