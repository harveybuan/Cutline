// Sums for what is drawn over the clips and lanes: line heights, keyframe places, fades and
// zoom. Nothing here edits. Times are ticks.
import type { Keyframe, Transition } from './engine-types';

import { TICKS } from './engine-types';
import { fraction } from './pro-values';

export type Span = { min: number; max: number };
export const VOLUME: Span = { min: -60, max: 15 };
export const OPACITY: Span = { min: 0, max: 100 };

export const bounded = (value: number, { min, max }: Span) => Math.min(max, Math.max(min, value));
/** Where a value sits in a box of this height, with a little room above and below. */
export const yOf = (value: number, span: Span, height: number, pad = 3) =>
  pad + (1 - (bounded(value, span) - span.min) / (span.max - span.min)) * (height - pad * 2);
export const valueAt = (y: number, span: Span, height: number, pad = 3) => {
  const part = 1 - (y - pad) / Math.max(1, height - pad * 2);
  return Math.round(bounded(span.min + part * (span.max - span.min), span) * 10) / 10;
};

export type Point = { x: number; value: number; time: number; hold: boolean };
type Placed = { source_in: number; duration: number; speed: number; reverse?: boolean };
/** Keyframes as places across a clip this wide, left to right. */
export function pointsOf(clip: Placed, keys: Keyframe[], width: number): Point[] {
  return keys
    .map((frame) => ({
      x: fraction(clip, frame.time) * width,
      value: 'Float' in frame.value ? frame.value.Float : 0,
      time: frame.time,
      hold: /hold/i.test(frame.interp),
    }))
    .sort((a, b) => a.x - b.x);
}
/** The line through the points, flat before the first and after the last. */
export function lineOf(points: Point[], flat: number, width: number, y: (v: number) => number) {
  if (!points.length) return `0,${y(flat)} ${width},${y(flat)}`;
  const line = [`0,${y(points[0].value)}`];
  points.forEach((point, n) => {
    const before = points[n - 1];
    if (before?.hold) line.push(`${point.x},${y(before.value)}`);
    line.push(`${point.x},${y(point.value)}`);
  });
  line.push(`${width},${y(points[points.length - 1].value)}`);
  return line.join(' ');
}
/** The keyframes a drag at this place moves: both ends of a segment, or the nearest end. */
export function segmentAt(points: Point[], x: number) {
  const next = points.findIndex((p) => p.x >= x);
  if (next === -1) return points.slice(-1);
  return points.slice(Math.max(0, next - 1), next + 1);
}

export type Fades = { in?: Transition; out?: Transition };
/** The transitions at each end of every clip, found once for the whole sequence. */
export function fadesOf(transitions: Transition[]) {
  const found = new Map<number, Fades>();
  const at = (clip: number) => {
    let fades = found.get(clip);
    if (!fades) found.set(clip, (fades = {}));
    return fades;
  };
  for (const t of transitions) {
    if (t.to !== null) at(t.to).in = t;
    if (t.from !== null) at(t.from).out = t;
  }
  return found;
}
/** How much of a transition lies inside the clip at one end. */
export const fadeLength = (
  clip: { start: number; duration: number },
  edge: 'in' | 'out',
  t?: Transition
) =>
  !t
    ? 0
    : Math.max(
        0,
        edge === 'in' ? t.start + t.duration - clip.start : clip.start + clip.duration - t.start
      );
/** The frames to ask for after a fade grew by this many ticks. A cross fade grows both ways. */
export function fadeFrames(transition: Transition | undefined, grown: number, frame: number) {
  const delta = Math.round(grown / frame);
  if (!transition) return delta;
  const shared = transition.from !== null && transition.to !== null;
  return Math.round(transition.duration / frame) + delta * (shared ? 2 : 1);
}

export const HEIGHT = { low: 24, high: 240 };
export const trackHeight = (next: number) =>
  Math.round(Math.min(HEIGHT.high, Math.max(HEIGHT.low, next)));

/** The scroll place that keeps a time under the same spot of the view. */
export const scrollFor = (time: number, x: number, scale: number) =>
  Math.max(0, (time / TICKS) * scale - x);
/** The scale after a wheel or pinch step. */
export const wheelScale = (scale: number, delta: number, low: number, high: number) =>
  Math.min(high, Math.max(low, scale * Math.exp(-Math.max(-60, Math.min(60, delta)) * 0.01)));

/** How far to scroll down at first, so that the lowest picture and the first sound are in view. */
export function firstScroll(rows: { kind: string; top: number; height: number }[], room: number) {
  const sound = rows.find((row) => row.kind === 'audio');
  const last = rows.at(-1);
  const end = last ? last.top + last.height : 0;
  if (!sound || end <= room) return 0;
  return Math.round(Math.min(end - room, Math.max(0, sound.top - room / 2)));
}
