// Which YouTube clip plays next, so that it can wait on its first frame before the cut.
import type { Clip } from '../studio/types';

import { endOf } from './editor-timeline';

/** Two halves of one shot. The video simply runs on, so there is nothing to prepare. */
export const joined = (a: Clip, b: Clip) =>
  a.AssetId === b.AssetId &&
  Math.abs(b.Start - endOf(a)) < 0.02 &&
  Math.abs(b.Offset - a.Offset - a.Duration) < 0.05;

/** The next clip that starts somewhere the video will not reach by playing on. */
export function upcoming(clips: Clip[], current: Clip | undefined, time: number): Clip | undefined {
  const rest = clips
    .filter((c) => c.Id !== current?.Id && c.Start > (current ? current.Start : time))
    .sort((a, b) => a.Start - b.Start);
  let last = current;
  for (const clip of rest) {
    if (!last || !joined(last, clip)) return clip;
    last = clip;
  }
  return undefined;
}
