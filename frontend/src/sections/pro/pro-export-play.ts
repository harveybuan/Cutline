// Sums of the export preview: the part that is chosen and where playing it starts. Seconds.
import type { Range } from './pro-export-settings';

export function boundsOf(
  range: Range,
  marks: {
    in: number | null;
    /** The last frame that is exported, not the end of it. */
    out: number | null;
    area?: [number, number];
    length: number;
    frame: number;
  }
): [number, number] {
  const { length, area, frame } = marks;
  if (range.mode === 'custom') return [range.start, range.end];
  if (range.mode === 'inOut')
    return [marks.in ?? 0, marks.out === null ? length : Math.min(length, marks.out + frame)];
  if (range.mode === 'workArea' && area) return area;
  return [0, length];
}

/** Where the preview rests: inside the range, on its last frame at the latest. */
export const restAt = (time: number, from: number, to: number, frame: number) =>
  Math.max(from, Math.min(time, to - frame));

/** What to ask of the engine, or nothing when the range is empty. */
export function playSpan(at: number, from: number, to: number, frame: number) {
  if (!(to > from)) return undefined;
  // Half a frame of room, for places that do not divide evenly.
  const inside = at >= from && at < to - frame * 1.5;
  return { from, to, at: inside ? at : from };
}
