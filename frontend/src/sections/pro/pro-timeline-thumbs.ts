// Where the pictures along a video clip go, and the queue that reads them a few at a time.
// No React and no engine calls, so Node can test it.
import { TICKS } from './engine-types';

export type Tile = {
  /** Which picture along the clip. */
  index: number;
  left: number;
  width: number;
  /** Seconds into the file. */
  at: number;
};
type Placed = { sourceIn: number; duration: number; speed: number; reverse: boolean };

/**
 * The pictures of a clip this wide that touch the span `from` to `to`, side by side from its
 * start. A clip with no room for two shows only its first.
 */
export function thumbTiles(
  clip: Placed,
  {
    width,
    tile,
    from,
    to,
    scale,
  }: { width: number; tile: number; from: number; to: number; scale: number }
): Tile[] {
  if (!(tile > 0) || !(scale > 0) || to <= from) return [];
  const speed = Math.abs(clip.speed);
  const first = clip.sourceIn / TICKS;
  const last = first + (clip.duration / TICKS) * speed;
  const at = (px: number) =>
    Math.max(
      0,
      clip.reverse ? last - (px / scale) * speed - 1 / TICKS : first + (px / scale) * speed
    );
  if (width < tile * 2)
    return from < tile ? [{ index: 0, left: 0, width: Math.min(tile, width), at: at(0) }] : [];
  const tiles: Tile[] = [];
  for (let n = Math.max(0, Math.floor(from / tile)); n * tile < Math.min(to, width); n++)
    tiles.push({ index: n, left: n * tile, width: tile, at: at(n * tile) });
  return tiles;
}

type Job = { read: () => Promise<string>; tell: Set<(url: string) => void>; running: boolean };

/**
 * Reads pictures only after the view has been still for a moment, `most` at a time, and keeps
 * the last `keep`. A picture nobody waits for any more is not read.
 */
export function pictureQueue({
  most,
  keep,
  still,
  now = () => Date.now(),
  later = (fn: () => void, ms: number) => void setTimeout(fn, ms),
}: {
  most: number;
  keep: number;
  /** Milliseconds. */
  still: number;
  now?: () => number;
  later?: (fn: () => void, ms: number) => void;
}) {
  const known = new Map<string, string>();
  const jobs = new Map<string, Job>();
  let running = 0;
  let touched = -Infinity;
  let waiting = false;

  function schedule() {
    if (waiting) return;
    waiting = true;
    later(pump, Math.max(0, still - (now() - touched)));
  }
  function pump() {
    waiting = false;
    if (now() - touched < still) {
      schedule();
      return;
    }
    for (const [name, job] of jobs) {
      if (running >= most) break;
      if (!job.running) start(name, job);
    }
  }
  function start(name: string, job: Job) {
    job.running = true;
    running++;
    const end = () => {
      running--;
      jobs.delete(name);
      if (jobs.size) schedule();
    };
    job.read().then(
      (url) => {
        known.set(name, url);
        if (known.size > keep) known.delete(known.keys().next().value!);
        job.tell.forEach((fn) => fn(url));
        end();
      },
      // A missing file: its clip stays without a picture. It is asked for again when redrawn.
      end
    );
  }
  return {
    /** A picture already read. */
    get(name: string) {
      const url = known.get(name);
      if (url !== undefined) {
        known.delete(name);
        known.set(name, url);
      }
      return url;
    },
    /** The view moved. */
    touch() {
      touched = now();
    },
    /** Ask for a picture. The answer is called once at most. Call the result to stop waiting. */
    load(name: string, read: () => Promise<string>, tell: (url: string) => void) {
      let job = jobs.get(name);
      if (!job) jobs.set(name, (job = { read, tell: new Set(), running: false }));
      job.tell.add(tell);
      schedule();
      return () => {
        job.tell.delete(tell);
        if (!job.running && !job.tell.size && jobs.get(name) === job) jobs.delete(name);
      };
    },
  };
}
