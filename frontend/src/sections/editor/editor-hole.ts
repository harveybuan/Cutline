// A YouTube clip plays in a native view behind the page. These describe the clear area it shows
// through. Everything below the clip is cut away there, and everything above is drawn over it.
import type { Clip, Asset } from '../studio/types';

import { clamp } from './editor-timeline';

export type Box = { left: number; top: number; width: number; height: number };
type Size = { Width: number; Height: number };

/** Where a clip's whole picture lies, in fractions of the canvas. It may reach past the edges. */
export function placed(clip: Clip, asset: Size & Partial<Asset>, canvas: Size): Box {
  const shape = asset.Width / asset.Height / (canvas.Width / canvas.Height);
  const width = clip.Scale * Math.min(1, shape);
  const height = clip.Scale * Math.min(1, 1 / shape);
  return { left: clip.X - width / 2, top: clip.Y - height / 2, width, height };
}
/** The part of it that is on the canvas. */
export function visiblePart(box: Box): Box {
  const left = clamp(box.left);
  const top = clamp(box.top);
  return {
    left,
    top,
    width: Math.max(0, clamp(box.left + box.width) - left),
    height: Math.max(0, clamp(box.top + box.height) - top),
  };
}
/** Clips an element to everything except the box. */
export function around(box: Box, unit: 'px' | '%'): string {
  const n = (v: number) => Number((unit === '%' ? v * 100 : v).toFixed(3)) + unit;
  const [l, t, r, b] = [box.left, box.top, box.left + box.width, box.top + box.height].map(n);
  const hole = [l + ' ' + t, r + ' ' + t, r + ' ' + b, l + ' ' + b, l + ' ' + t].join(', ');
  return 'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ' + hole + ')';
}
