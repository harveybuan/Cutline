// What an agent's tool calls do to the project. Every value comes from a model, so each one is
// checked here, and a refusal says what to send instead.
import type { Clip, Asset, Project } from '../studio/types';

import { DRIFTS, ARRIVALS } from '../editor/editor-motion';
import { follow, splitLinked, removeLinked } from '../editor/editor-links';
import {
  endOf,
  round,
  MAX_END,
  canSplit,
  makeClip,
  MAX_CLIPS,
  MAX_TRACK,
  makeTitle,
  withClips,
  MIN_LENGTH,
  projectEnd,
  withDuration,
  normaliseRange,
} from '../editor/editor-timeline';

export type Args = Record<string, unknown>;
export const CANVAS: Record<string, [number, number]> = {
  '16:9': [1920, 1080],
  '9:16': [1080, 1920],
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
};

export function number(args: Args, name: string, min: number, max: number): number | undefined {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw Error(name + ' must be a number from ' + min + ' to ' + round(max) + '.');
  return value;
}
export function need(args: Args, name: string, min: number, max: number): number {
  const value = number(args, name, min, max);
  if (value === undefined) throw Error(name + ' is required.');
  return value;
}
export function words(args: Args, name: string, max = 2000): string {
  const value = args[name];
  if (typeof value !== 'string' || !value.trim()) throw Error(name + ' is required.');
  if (value.length > max) throw Error(name + ' is too long.');
  return value;
}
function track(args: Args): number | undefined {
  const value = number(args, 'track', 1, MAX_TRACK + 1);
  if (value !== undefined && !Number.isInteger(value)) throw Error('track must be a whole number.');
  return value === undefined ? undefined : value - 1;
}
function named(args: Args, name: string, options: readonly (readonly [string, string])[]) {
  const value = args[name];
  if (value === undefined) return undefined;
  if (value === 'none') return '';
  if (typeof value === 'string' && value && options.some(([id]) => id === value)) return value;
  throw Error(
    name +
      ' must be none or one of ' +
      options
        .map(([id]) => id)
        .filter(Boolean)
        .join(', ') +
      '.'
  );
}
function find(p: Project, args: Args): Clip {
  const clip = p.Clips.find((c) => c.Id === args.id);
  if (!clip) throw Error('There is no clip with that id. Call get_project for the current ids.');
  return clip;
}

export function describe(p: Project, playhead: number, usable: (asset: Asset) => boolean) {
  return {
    name: p.Name,
    canvas: { width: p.Width, height: p.Height },
    duration: projectEnd(p.Clips),
    playhead: round(playhead),
    marked_range: p.In || p.Out ? { in: p.In, out: p.Out || projectEnd(p.Clips) } : null,
    sources: p.Assets.map((a) => ({
      id: a.Id,
      name: a.Name,
      duration: a.Duration,
      kind: a.Still ? 'picture' : a.Width ? 'video' : 'audio',
      youtube: a.YouTube || undefined,
      ready_to_export: usable(a),
    })),
    clips: [...p.Clips].sort((a, b) => a.Start - b.Start || a.Track - b.Track).map(clipOut),
  };
}
export function clipOut(c: Clip) {
  return {
    id: c.Id,
    ...(c.AssetId ? { source_id: c.AssetId, source_in: c.Offset } : { text: c.Text }),
    track: c.Track + 1,
    start: c.Start,
    end: endOf(c),
    duration: c.Duration,
    ...(c.Part && { part: c.Part === 'audio' ? 'sound' : 'picture' }),
    ...(c.Link && { link: c.Link }),
    fade_in: c.FadeIn,
    fade_out: c.FadeOut,
    x: c.X,
    y: c.Y,
    ...(c.Enter && { enter: c.Enter }),
    ...(c.Exit && { exit: c.Exit }),
    ...(c.Drift && { drift: c.Drift }),
    ...(c.AssetId
      ? { scale: c.Scale, volume: c.Volume }
      : { color: c.Color, font_size: c.FontSize }),
  };
}

function change(clip: Clip, asset: Asset | undefined, args: Args): Clip {
  const title = !clip.AssetId;
  for (const name of ['text', 'color', 'font_size'])
    if (args[name] !== undefined && !title) throw Error(name + ' only applies to titles.');
  for (const name of ['source_in', 'volume', 'scale'])
    if (args[name] !== undefined && title) throw Error(name + ' does not apply to titles.');
  const Start = number(args, 'start', 0, MAX_END) ?? clip.Start;
  const Offset = asset
    ? (number(args, 'source_in', 0, asset.Duration - MIN_LENGTH) ?? clip.Offset)
    : 0;
  const room = Math.min(MAX_END - Start, asset ? asset.Duration - Offset : MAX_END);
  const Duration =
    number(args, 'duration', MIN_LENGTH, room) ?? Math.min(clip.Duration, round(room));
  let next = withDuration({ ...clip, Start, Offset }, Duration);
  const FadeIn = number(args, 'fade_in', 0, Duration) ?? next.FadeIn;
  const FadeOut = number(args, 'fade_out', 0, Duration) ?? next.FadeOut;
  if (FadeIn + FadeOut > Duration + 1e-6) throw Error('The fades are longer than the clip.');
  next = {
    ...next,
    FadeIn,
    FadeOut,
    Track: track(args) ?? clip.Track,
    Volume: number(args, 'volume', 0, 2) ?? clip.Volume,
    X: number(args, 'x', 0, 1) ?? clip.X,
    Y: number(args, 'y', 0, 1) ?? clip.Y,
    Scale: number(args, 'scale', 0.1, 8) ?? clip.Scale,
    FontSize: Math.round(number(args, 'font_size', 8, 512) ?? clip.FontSize),
    Enter: named(args, 'enter', ARRIVALS) ?? clip.Enter,
    Exit: named(args, 'exit', ARRIVALS) ?? clip.Exit,
    Drift: named(args, 'drift', DRIFTS) ?? clip.Drift,
  };
  if (args.text !== undefined) next.Text = words(args, 'text');
  if (args.color !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(String(args.color))) throw Error('color must look like #RRGGBB.');
    next.Color = String(args.color);
  }
  return next;
}

/** Returns the edited project, or undefined when the tool is not a plain edit. */
export function applyEdit(p: Project, tool: string, args: Args): Project | undefined {
  switch (tool) {
    case 'update_clip': {
      const clip = find(p, args);
      const next = change(
        clip,
        p.Assets.find((a) => a.Id === clip.AssetId),
        args
      );
      // Volume and fades given for a picture are meant for its sound as well.
      const clips = follow(p.Clips, next).map((c) =>
        clip.Part === 'video' && clip.Link && c.Link === clip.Link && c.Id !== clip.Id
          ? {
              ...c,
              ...(args.volume !== undefined && { Volume: next.Volume }),
              ...((args.fade_in !== undefined || args.fade_out !== undefined) && {
                FadeIn: Math.min(next.FadeIn, c.Duration),
                FadeOut: Math.min(next.FadeOut, Math.max(0, c.Duration - next.FadeIn)),
              }),
            }
          : c
      );
      return withClips(p, clips);
    }
    case 'split_clip': {
      const clip = find(p, args);
      const time = need(args, 'time', 0, MAX_END);
      if (!canSplit(clip, time))
        throw Error(
          'time must fall inside the clip, from ' + clip.Start + ' to ' + endOf(clip) + '.'
        );
      if (p.Clips.length >= MAX_CLIPS) throw Error('The timeline is full.');
      return withClips(p, splitLinked(p.Clips, clip, time));
    }
    case 'delete_clip': {
      const clip = find(p, args);
      return withClips(p, removeLinked(p.Clips, clip));
    }
    case 'add_clip': {
      if (p.Clips.length >= MAX_CLIPS) throw Error('The timeline is full.');
      const asset = p.Assets.find((a) => a.Id === args.source_id);
      if (!asset) throw Error('There is no source with that id. Call get_project for them.');
      const start = number(args, 'start', 0, MAX_END) ?? projectEnd(p.Clips);
      const clip = makeClip(asset, start, asset.Width ? 1 : 0);
      return withClips(p, [...p.Clips, change(clip, asset, args)]);
    }
    case 'add_title': {
      if (p.Clips.length >= MAX_CLIPS) throw Error('The timeline is full.');
      const start = need(args, 'start', 0, MAX_END - MIN_LENGTH);
      const duration = number(args, 'duration', MIN_LENGTH, MAX_END - start) ?? 4;
      const above = Math.max(
        1,
        ...p.Clips.filter((c) => c.Start < start + duration && endOf(c) > start).map((c) => c.Track)
      );
      const clip = makeTitle(start, track(args) ?? Math.min(above + 1, MAX_TRACK));
      words(args, 'text');
      return withClips(p, [...p.Clips, change(withDuration(clip, duration), undefined, args)]);
    }
    case 'set_project': {
      const next = { ...p };
      if (args.name !== undefined) next.Name = words(args, 'name', 100).trim();
      if (args.aspect !== undefined) {
        const size = CANVAS[String(args.aspect)];
        if (!size) throw Error('aspect must be one of ' + Object.keys(CANVAS).join(', ') + '.');
        [next.Width, next.Height] = size;
      }
      const end = projectEnd(p.Clips);
      const from = number(args, 'range_in', 0, end);
      const to = number(args, 'range_out', 0, end);
      if (from !== undefined || to !== undefined)
        Object.assign(next, normaliseRange(from ?? p.In, to ?? p.Out, end));
      return next;
    }
    default:
      return undefined;
  }
}
