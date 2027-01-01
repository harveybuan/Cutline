// Choosing an object in the picture: the clicks so far, and what they found. Nothing here touches
// the edit until a use is picked.
import type { Path, Point } from './pro-geometry';

/** 1 belongs to the object, 0 does not, 2 and 3 are the first and last corner of a box. */
export type Click = [x: number, y: number, kind: 0 | 1 | 2 | 3];
export type Outline = { path: Path; hole: boolean };
export type Found = {
  outlines: Outline[];
  /** The part of the picture it covers, 0 to 1. */
  share: number;
  /** How sure the model is, 0 to 1. */
  good: number;
  /** A single click can mean something small or large: which of the three this is. */
  part: number | null;
};
/** `track` changes nothing in the picture. A number is an effect that is on the clip already. */
export type Use = 'cutout' | 'blur' | 'pixelate' | 'colour' | 'track' | number;
export type Choice = {
  clip: number;
  /** Seconds of the edit. Another moment shows another picture. */
  time: number;
  clicks: Click[];
  part?: number;
};

/** Something the detector knows, in the clip's own pixels: left, top, right and bottom. */
export type Subject = {
  /** The same for this picture, however often it is asked. */
  number: number;
  kind: string;
  sure: number;
  box: [number, number, number, number];
};
export const cornersOf = ({ box: [x0, y0, x1, y1] }: Subject): Point[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
/** Where the names stand on the page: each above its box, or at the nearest place that is free. */
export function namePlaces(tops: Point[], width: number, height: number): Point[] {
  const [wide, high] = [NAME[0] + 2, NAME[1] + 2];
  const [right, bottom] = [Math.max(width - NAME[0], 0), Math.max(height - NAME[1], 0)];
  const all: Point[] = [];
  for (const [x, y] of tops) {
    const first: Point = [Math.min(Math.max(x, 0), right), Math.min(Math.max(y, 0), bottom)];
    const free = ([a, b]: Point) =>
      all.every(([c, d]) => Math.abs(a - c) >= wide || Math.abs(b - d) >= high);
    const places: Point[] = [first];
    for (let across = -all.length; across <= all.length; across++)
      for (let down = -all.length; down <= all.length; down++)
        places.push([first[0] + across * wide, first[1] + down * high]);
    const far = ([a, b]: Point) => Math.hypot(a - first[0], b - first[1]);
    const fitting = places.filter(
      (at) => at[0] >= 0 && at[1] >= 0 && at[0] <= right && at[1] <= bottom && free(at)
    );
    all.push(fitting.sort((a, b) => far(a) - far(b))[0] ?? first);
  }
  return all;
}
/** Page pixels of a name. */
export const NAME: Point = [92, 20];

/** As many as the model takes. */
export const MOST = 16;
/** Page pixels a press may move and still be a click. */
export const STILL = 4;

const isBox = (click: Click) => click[2] > 1;
/** The first click always belongs to the object: there is nothing yet to take it away from. */
export function withClick(choice: Choice, at: Point, away: boolean): Choice {
  const first = !choice.clicks.length;
  if (choice.clicks.length >= MOST) return choice;
  return {
    ...choice,
    clicks: [...choice.clicks, [at[0], at[1], away && !first ? 0 : 1]],
    // Another click says more than the size that was picked for the first one.
    part: undefined,
  };
}
/**
 * A box is a new beginning. All four corners are needed: on a clip that is turned, what stands
 * upright on the page does not in the clip's picture, and the box becomes the one around it.
 */
export function withBox(choice: Choice, corners: Point[]): Choice {
  const along = (axis: 0 | 1) => corners.map((corner) => corner[axis]);
  return {
    ...choice,
    part: undefined,
    clicks: [
      [Math.min(...along(0)), Math.min(...along(1)), 2],
      [Math.max(...along(0)), Math.max(...along(1)), 3],
    ],
  };
}
/** Takes the last click back, or the box as a whole. */
export function withoutLast(choice: Choice): Choice {
  const last = choice.clicks.at(-1);
  const gone = last && isBox(last) ? 2 : 1;
  return { ...choice, part: undefined, clicks: choice.clicks.slice(0, -gone) };
}
/** The next smaller or larger reading of a single click, or nothing at the end. */
export function otherPart(found: Found | undefined, by: -1 | 1) {
  if (found?.part === null || found?.part === undefined) return undefined;
  const next = found.part + by;
  return next < 0 || next > 2 ? undefined : next;
}
/** Whether what was chosen is still what the monitor shows. */
export const fits = (choice: Choice | undefined, clip: number | undefined, time: number) =>
  !!choice && choice.clip === clip && Math.abs(choice.time - time) < 1e-4;
