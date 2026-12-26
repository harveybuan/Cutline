// How a clip arrives, leaves and moves while it is shown. The renderer has the same formulas in
// graph.rs, and tests/motion.json holds both to the same positions.
import type { Clip } from '../studio/types';

import { clamp } from './editor-timeline';

export const ARRIVALS = [
  ['', 'None'],
  ['slide_up', 'Slide up'],
  ['slide_down', 'Slide down'],
  ['slide_left', 'Slide left'],
  ['slide_right', 'Slide right'],
  ['pop', 'Pop'],
] as const;
export const DRIFTS = [
  ['', 'None'],
  ['zoom_in', 'Zoom in'],
  ['zoom_out', 'Zoom out'],
  ['pan_left', 'Pan left'],
  ['pan_right', 'Pan right'],
] as const;
const ARRIVAL = 0.6;
const SIDE: Record<string, [number, number]> = {
  slide_left: [-1, 0],
  slide_right: [1, 0],
  slide_up: [0, -1],
  slide_down: [0, 1],
};

/** The part of the canvas a clip covers, as fractions. The picture keeps its own shape. */
export function covered(clip: Clip, asset: Size, canvas: Size) {
  const shape = asset.Width / asset.Height / (canvas.Width / canvas.Height);
  const side = (center: number, size: number) => {
    const from = clamp(center - size / 2);
    return [from, clamp(center + size / 2) - from];
  };
  const [left, width] = side(clip.X, clip.Scale * Math.min(1, shape));
  const [top, height] = side(clip.Y, clip.Scale * Math.min(1, 1 / shape));
  return { left, top, width, height };
}

type Size = { Width: number; Height: number };
type Moving = Pick<Clip, 'Start' | 'Duration' | 'Enter' | 'Exit' | 'Drift'>;
/** Offsets are fractions of the canvas. The clip scales around its own position. */
export function pose(clip: Moving, time: number) {
  const elapsed = time - clip.Start;
  const ease = Math.min(ARRIVAL, clip.Duration / 2);
  const p = clamp(elapsed / ease);
  const q = clamp((elapsed - clip.Duration + ease) / ease);
  const u = clamp(elapsed / clip.Duration);
  let scale = 1;
  let x = 0;
  let y = 0;
  const arrive = (1 - p) ** 3;
  const leave = q ** 3;
  const from = SIDE[clip.Enter ?? ''];
  const to = SIDE[clip.Exit ?? ''];
  if (from) {
    x -= from[0] * arrive;
    y -= from[1] * arrive;
  }
  if (to) {
    x += to[0] * leave;
    y += to[1] * leave;
  }
  if (clip.Enter === 'pop')
    scale *= Math.max(0.02, 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2);
  if (clip.Exit === 'pop') scale *= Math.max(0.02, 1 - leave);
  if (clip.Drift === 'zoom_in') scale *= 1 + 0.15 * u;
  if (clip.Drift === 'zoom_out') scale *= 1.15 - 0.15 * u;
  if (clip.Drift === 'pan_left' || clip.Drift === 'pan_right') {
    scale *= 1.12;
    x += (clip.Drift === 'pan_left' ? 1 : -1) * 0.05 * (1 - 2 * u);
  }
  return { scale, x, y };
}
