// Pure timeline operations in seconds. Keep source intervals independent of timeline placement.
import type { Clip, Asset, Project } from '../studio/types';

export const MIN_LENGTH = 0.05;
export const MAX_END = 86400;
export const MAX_TRACK = 15;
export const MAX_CLIPS = 1000;
export const FPS = 30;
export const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
export const round = (n: number) => Math.round(n * 1e6) / 1e6;
export const endOf = (c: Clip) => round(c.Start + c.Duration);
export const projectEnd = (clips: Clip[]) => clips.reduce((end, c) => Math.max(end, endOf(c)), 0);
export const clipAt = (clips: Clip[], t: number) =>
  clips.reduce<Clip | undefined>(
    (top, c) => (t >= c.Start && t < endOf(c) && (!top || top.Track <= c.Track) ? c : top),
    undefined
  );
export const clipLabel = (clip: Clip, asset?: Asset) =>
  clip.Text || asset?.Name || 'Missing source';

export function makeClip(asset: Asset, start: number, track: number): Clip {
  return {
    Id: crypto.randomUUID(),
    AssetId: asset.Id,
    Track: track,
    Start: start,
    Offset: 0,
    Duration: asset.Still ? 5 : asset.Duration,
    Volume: 1,
    FadeIn: 0,
    FadeOut: 0,
    X: 0.5,
    Y: 0.5,
    Scale: 1,
    Text: '',
    Color: '#FFFFFF',
    FontSize: 72,
  };
}

export function makeTitle(start: number, track: number): Clip {
  return {
    Id: crypto.randomUUID(),
    AssetId: '',
    Track: track,
    Start: start,
    Offset: 0,
    Duration: 4,
    Volume: 0,
    FadeIn: 0,
    FadeOut: 0,
    X: 0.5,
    Y: 0.5,
    Scale: 1,
    Text: 'Your title',
    Color: '#FFFFFF',
    FontSize: 72,
  };
}

export function withDuration(clip: Clip, duration: number): Clip {
  const FadeIn = Math.min(duration, clip.FadeIn);
  return {
    ...clip,
    Duration: duration,
    FadeIn,
    FadeOut: Math.min(clip.FadeOut, duration - FadeIn),
  };
}

export function trim(clip: Clip, side: 'left' | 'right', delta: number, asset?: Asset): Clip {
  if (side === 'left') {
    const start = clip.Text ? 0 : Math.max(0, clip.Start - clip.Offset);
    const shift = clamp(delta, start - clip.Start, clip.Duration - MIN_LENGTH);
    return withDuration(
      {
        ...clip,
        Start: round(clip.Start + shift),
        Offset: clip.Text ? 0 : round(clip.Offset + shift),
      },
      round(clip.Duration - shift)
    );
  }
  const max = Math.min(MAX_END - clip.Start, asset ? asset.Duration - clip.Offset : MAX_END);
  return withDuration(clip, clamp(round(clip.Duration + delta), MIN_LENGTH, max));
}

export const canSplit = (clip: Clip, time: number) =>
  round(time - clip.Start) >= MIN_LENGTH && round(endOf(clip) - time) >= MIN_LENGTH;

export function split(clip: Clip, time: number): Clip[] {
  if (!canSplit(clip, time)) return [clip];
  const first = round(time - clip.Start);
  return [
    withDuration({ ...clip, FadeOut: 0 }, first),
    withDuration(
      {
        ...clip,
        Id: crypto.randomUUID(),
        Start: time,
        Offset: clip.Text ? 0 : round(clip.Offset + first),
        FadeIn: 0,
      },
      round(clip.Duration - first)
    ),
  ];
}

export function snap(time: number, points: number[], tolerance: number, duration = 0) {
  let delta = tolerance;
  for (const point of points) {
    for (const edge of [time, time + duration]) {
      if (Math.abs(point - edge) < Math.abs(delta)) delta = point - edge;
    }
  }
  return delta === tolerance ? time : round(time + delta);
}

export function move(
  clip: Clip,
  start: number,
  track: number,
  points: number[] = [],
  tolerance = 0
): Clip {
  return {
    ...clip,
    Start: clamp(snap(start, points, tolerance, clip.Duration), 0, MAX_END - clip.Duration),
    Track: clamp(track, 0, MAX_TRACK),
  };
}

export function dissolve(incoming: Clip, previous: Clip): Clip {
  const seconds = Math.min(1, incoming.Duration / 2, previous.Duration / 2);
  return {
    ...incoming,
    Start: round(endOf(previous) - seconds),
    FadeIn: seconds,
    FadeOut: Math.min(incoming.FadeOut, incoming.Duration - seconds),
  };
}

export function alpha(c: Clip, time: number) {
  if (time < c.Start || time >= endOf(c)) return 0;
  const elapsed = time - c.Start;
  return (
    (c.FadeIn ? clamp(elapsed / c.FadeIn) : 1) *
    (c.FadeOut ? clamp((c.Duration - elapsed) / c.FadeOut) : 1)
  );
}

type Range = Pick<Project, 'In' | 'Out'>;
export function normaliseRange(start: number, finish: number, end: number): Range {
  const In = clamp(start, 0, end);
  const Out = clamp(finish, 0, end);
  return round((Out || end) - In) < MIN_LENGTH ? { In: 0, Out: 0 } : { In, Out };
}

export function mark(range: Range, side: keyof Range, time: number, end: number): Range {
  if (side === 'In') {
    const In = clamp(time, 0, end - MIN_LENGTH);
    return { In, Out: round(range.Out - In) >= MIN_LENGTH ? range.Out : 0 };
  }
  const Out = clamp(time, MIN_LENGTH, end);
  return { In: round(Out - range.In) >= MIN_LENGTH ? range.In : 0, Out };
}

export function withClips(project: Project, clips: Clip[]): Project {
  return {
    ...project,
    Clips: clips,
    ...normaliseRange(project.In, project.Out, projectEnd(clips)),
  };
}

// Pool the highest peaks in each drawn column. Intersect the visible window with the trimmed original.
export function peaksInClip(
  asset: Asset,
  clip: Pick<Clip, 'Duration' | 'Offset'>,
  columns: number
) {
  const bins = asset.Peaks;
  if (!bins.length || !asset.Duration || !columns) return [];
  const start = (clip.Offset * bins.length) / asset.Duration;
  const step = (clip.Duration * bins.length) / asset.Duration / columns;
  return Array.from({ length: columns }, (_, i) => {
    let max = 0;
    const limit = Math.min(bins.length, Math.ceil(start + (i + 1) * step));
    for (let bin = Math.floor(start + i * step); bin < limit; bin += 1)
      max = Math.max(max, bins[bin]);
    return max;
  });
}

function pad(n: number, digits = 2) {
  return String(n).padStart(digits, '0');
}

export function formatTime(time: number, precision = 3) {
  const units = 10 ** precision;
  const value = Math.round(Math.max(0, time) * units);
  const seconds = Math.floor(value / units);
  const hours = Math.floor(seconds / 3600);
  return (
    (hours ? pad(hours) + ':' : '') +
    pad(Math.floor(seconds / 60) % 60) +
    ':' +
    pad(seconds % 60) +
    (precision ? '.' + pad(value % units, precision) : '')
  );
}

export function parseTime(text: string): number | undefined {
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(text.trim())) return undefined;
  const parts = text.trim().split(':').map(Number);
  if (parts.slice(1).some((n) => n >= 60)) return undefined;
  const value = parts.reduce((t, n) => t * 60 + n, 0);
  return Number.isFinite(value) ? value : undefined;
}

export function timelineStep(px: number) {
  const candidates = [
    0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600,
    43200,
  ];
  return candidates.find((n) => px * n >= 60) ?? MAX_END;
}

// Swap consecutive nonoverlapping clips without shifting either neighboring cut or other tracks.
export function swapClips(clips: Clip[], first: Clip, second: Clip): Clip[] {
  if (first.Track !== second.Track || endOf(first) > second.Start) return clips;
  return clips.map((item) => {
    if (item.Id === first.Id) return { ...second, Start: first.Start };
    if (item.Id === second.Id) return { ...first, Start: round(endOf(second) - first.Duration) };
    return item;
  });
}

// The persisted volume is the audible mix. Remember pre-mute values for this editor session.
export function toggleMuted(clips: Clip[], target: Clip[], saved: Map<string, number>): Clip[] {
  const ids = new Set(target.map((c) => c.Id));
  const muting = target.some((c) => c.Volume > 0);
  return clips.map((c) => {
    if (!ids.has(c.Id)) return c;
    if (muting) saved.set(c.Id, c.Volume);
    return { ...c, Volume: muting ? 0 : (saved.get(c.Id) ?? 1) };
  });
}
