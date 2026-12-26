// The sums of playing and placing: which part is played, where a step lands and what a button puts
// on the timeline. Times are seconds unless they are called ticks.

export type Kind = 'inToOut' | 'rolls' | 'toOut' | 'around';
export type Place = {
  playhead: number;
  markIn: number | null;
  markOut: number | null;
  start: number;
  end: number;
  fps: number;
};
export type Prefs = { preroll: number; postroll: number; step: number };
/** Where to play, and where the playhead goes back to when that is over. */
export type Part = { from: number; to: number; rest?: number };

export function readPrefs(values: unknown): Prefs {
  const playback = (values as { playback?: Record<string, unknown> } | undefined)?.playback ?? {};
  const one = (value: unknown, least: number, other: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= least ? value : other;
  return {
    preroll: one(playback.prerollSeconds, 0, 2),
    postroll: one(playback.postrollSeconds, 0, 2),
    step: Math.round(one(playback.stepManyFrames, 1, 5)),
  };
}

/** The mark out includes its own frame. Undefined when there is nothing to play. */
export function playRange(kind: Kind, at: Place, prefs: Prefs): Part | undefined {
  const { playhead, markIn, markOut, start, end, fps } = at;
  const inside = (time: number) => Math.min(end, Math.max(start, time));
  const first = markIn ?? start;
  const last = markOut === null ? end : inside(markOut + 1 / fps);
  let part: Part;
  if (kind === 'around')
    part = {
      from: inside(playhead - prefs.preroll),
      to: inside(playhead + prefs.postroll),
      rest: playhead,
    };
  else if (kind === 'toOut') part = { from: playhead, to: last };
  else if (last <= first) return undefined;
  else if (kind === 'inToOut') part = { from: first, to: last };
  else
    part = {
      from: inside(first - prefs.preroll),
      to: inside(last + prefs.postroll),
      rest: markOut ?? end,
    };
  // Half a frame is nothing.
  return part.to - part.from > 0.5 / fps ? part : undefined;
}

/** The place some frames on, on the frame grid and inside the file. */
export function stepFrames(time: number, by: number, fps: number, start: number, end: number) {
  const frame = Math.round(time * fps) + by;
  const first = Math.round(start * fps);
  const last = Math.max(first, Math.round(end * fps) - 1);
  return Math.min(last, Math.max(first, frame)) / fps;
}

const FORMATS: Record<string, 'png' | 'jpeg' | 'tiff' | 'bmp'> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  tif: 'tiff',
  tiff: 'tiff',
  bmp: 'bmp',
};
export const frameFormat = (path: string) =>
  FORMATS[/\.(\w+)$/.exec(path)?.[1].toLowerCase() ?? ''];

export type Stream = 'both' | 'picture' | 'sound';
/** `timeline.place` for the marked part of the source. All times in ticks. */
export function placeInput(
  source: {
    item: number;
    start: number;
    end: number;
    markIn: number | null;
    markOut: number | null;
  },
  frame: number,
  time: number,
  insert: boolean,
  stream: Stream
) {
  const sourceIn = source.markIn ?? source.start;
  const out = source.markOut === null ? source.end : Math.min(source.end, source.markOut + frame);
  if (out <= sourceIn) return undefined;
  return {
    item: source.item,
    time,
    insert,
    sourceIn,
    duration: out - sourceIn,
    video: stream !== 'sound',
    audio: stream !== 'picture',
  };
}
