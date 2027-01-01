// Which masks are one object, and what can go along with it.
import type { Sequence } from './engine-types';

type Named = { effect: number; mask: number; name: string };
export type Followed<M extends Named> = {
  /** Object Mask made it, so it can be followed as an object. */
  object: boolean;
  name: string;
  effect: number;
  masks: M[];
};
const HOLE = ', hole';
const base = (name: string) => (name.endsWith(HOLE) ? name.slice(0, -HOLE.length) : name);

/** The pieces and holes of an object are masks with the same name on one effect. */
export function objects<M extends Named>(masks: M[]): Followed<M>[] {
  const all: Followed<M>[] = [];
  for (const mask of masks) {
    const name = base(mask.name);
    const object = name.startsWith('Object');
    const same = all.find((o) => object && o.effect === mask.effect && o.name === name);
    if (same) same.masks.push(mask);
    else all.push({ object, name, effect: mask.effect, masks: [mask] });
  }
  return all;
}

/** Clips with a picture that are there at the same moment, the highest first. */
export function companions(
  sequence: Pick<Sequence, 'video'> | undefined,
  clip: number,
  at: number
) {
  const tracks = sequence?.video ?? [];
  const here = tracks.flatMap((track) =>
    track.items
      .filter((item) => item.clip !== clip && item.start <= at && at < item.end)
      .map((item) => ({ clip: item.clip, name: item.name, track: track.name }))
  );
  return here.reverse();
}
