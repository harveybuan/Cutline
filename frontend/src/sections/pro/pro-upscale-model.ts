// What a clip can be made larger with, and what to tell about it.
import type { Job } from './engine-types';

export type Way = 'model' | 'fast';
export type Wishes = { times: 2 | 4; way: Way; strength: number; x: number; y: number };
type Size = { width: number; height: number };
type Shown = Size & { url: string };
/** A part of the picture before and after, and what the whole takes. */
export type Look = {
  whole: Shown;
  before: Shown;
  after: Shown;
  from: Size;
  to: Size;
  /** Where the part is in the picture, all from 0 to 1: left, top, width and height. */
  part: [number, number, number, number];
  still: boolean;
  /** What the clip showed. The work is refused when that is something else by then. */
  item: number;
  frames: number;
  seconds: number;
  bytes: number;
};
export const startWishes: Wishes = { times: 2, way: 'model', strength: 100, x: 0.5, y: 0.5 };
export const WAYS: [Way, string, string][] = [
  ['model', 'AI', 'A small model on this Mac finds detail and removes the traces of compression'],
  ['fast', 'Fast', 'Sharpens edges without AI, and is done sooner'],
];

/** What the work itself needs to know. */
export const requestOf = ({ times, way, strength }: Wishes) => ({ times, way, strength });
const round = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
export function timeText(seconds: number) {
  if (seconds < 50) return `${Math.max(Math.ceil(seconds / 5) * 5, 5)} seconds`;
  if (seconds < 90) return 'a minute';
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes`;
  return `${round(seconds / 3600)} hours`;
}
export const sizeText = (bytes: number) =>
  bytes < 1e9 ? `${Math.max(Math.round(bytes / 1e6), 1)} MB` : `${round(bytes / 1e9)} GB`;
export const pixels = ({ width, height }: Size) => `${width} × ${height}`;
export const isUpscale = (job: Pick<Job, 'label'>) => job.label.startsWith('Upscale ');
/** Jobs somebody began and waits for, unlike those the engine does on its own. */
export const isAwaited = (job: Pick<Job, 'label'>) => /^(Upscale|Rasterize|Track) /.test(job.label);
