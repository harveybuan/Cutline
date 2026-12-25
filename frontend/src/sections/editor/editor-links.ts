// A video lies on the timeline as two clips, its picture and its sound. They share a `Link` and
// change together until the user separates them.
import type { Clip, Asset, Project } from '../studio/types';

import {
  endOf,
  round,
  split,
  MAX_END,
  canSplit,
  dissolve,
  swapClips,
  MAX_CLIPS,
  MAX_TRACK,
  MIN_LENGTH,
  withDuration,
} from './editor-timeline';

type Media = Pick<Asset, 'Width' | 'HasAudio'>;
/** The clip can be seen. */
export const pictured = (clip: Clip, asset?: Media) => !!asset?.Width && clip.Part !== 'audio';
/** The clip can be heard. */
export const sounds = (clip: Clip, asset?: Media) => !!asset?.HasAudio && clip.Part !== 'video';

export const partners = (clips: Clip[], clip: Clip) =>
  clip.Link ? clips.filter((c) => c.Link === clip.Link && c.Id !== clip.Id) : [];

/** The track for a clip's sound: the nearest one below that holds only sound and has room. */
function soundTrack(clips: Clip[], clip: Clip, assets: Map<string, Asset>) {
  for (let track = clip.Track - 1; track >= 0; track -= 1) {
    const lane = clips.filter((c) => c.Track === track);
    const fits = lane.every((c) => {
      if (!sounds(c, assets.get(c.AssetId)) || pictured(c, assets.get(c.AssetId))) return false;
      if (c.Start >= endOf(clip) || endOf(c) <= clip.Start) return true;
      // Pictures that dissolve into each other on one track keep their sound on one track too.
      return partners(clips, c).some((other) => other.Track === clip.Track);
    });
    if (fits) return track;
  }
  return -1;
}

/** Give the sound of every video its own clip. The picture keeps the clip's id. */
export function separate(project: Project): Project {
  const assets = new Map(project.Assets.map((a) => [a.Id, a]));
  const whole = (c: Clip) => {
    const asset = assets.get(c.AssetId);
    return !c.Part && pictured(c, asset) && sounds(c, asset);
  };
  let clips = project.Clips;
  for (const { Id } of project.Clips.filter(whole)) {
    if (clips.length >= MAX_CLIPS) break;
    let clip = clips.find((c) => c.Id === Id)!;
    let track = soundTrack(clips, clip, assets);
    if (track < 0) {
      if (clips.some((c) => c.Track >= MAX_TRACK)) continue;
      clips = clips.map((c) => ({ ...c, Track: c.Track + 1 }));
      clip = clips.find((c) => c.Id === Id)!;
      track = 0;
    }
    const Link = crypto.randomUUID();
    const sound: Clip = {
      ...clip,
      Link,
      Part: 'audio',
      Id: crypto.randomUUID(),
      Track: track,
      Enter: '',
      Exit: '',
      Drift: '',
    };
    clips = clips.flatMap((c) =>
      c.Id === Id ? [sound, { ...c, Link, Part: 'video' as const, Volume: 1 }] : [c]
    );
  }
  return clips === project.Clips ? project : { ...project, Clips: clips };
}

/** Put a changed clip back. Its partners move and trim by the same amount. */
export function follow(clips: Clip[], item: Clip): Clip[] {
  const before = clips.find((c) => c.Id === item.Id);
  if (!before) return clips;
  const by = {
    start: item.Start - before.Start,
    offset: item.Offset - before.Offset,
    length: item.Duration - before.Duration,
  };
  const still = !by.start && !by.offset && !by.length;
  return clips.map((c) => {
    if (c.Id === item.Id) return item;
    if (still || !item.Link || c.Link !== item.Link) return c;
    const Start = Math.min(MAX_END - MIN_LENGTH, Math.max(0, round(c.Start + by.start)));
    return withDuration(
      { ...c, Start, Offset: Math.max(0, round(c.Offset + by.offset)) },
      Math.max(MIN_LENGTH, round(c.Duration + by.length))
    );
  });
}

/** Cut a clip and its partners. The later halves belong together again. */
export function splitLinked(clips: Clip[], target: Clip, time: number): Clip[] {
  const later = target.Link && crypto.randomUUID();
  return clips.flatMap((c) => {
    if (c.Id !== target.Id && !(target.Link && c.Link === target.Link)) return [c];
    if (!canSplit(c, time)) return [later && c.Start >= time ? { ...c, Link: later } : c];
    const [first, second] = split(c, time);
    return [first, later ? { ...second, Link: later } : second];
  });
}

/** Copy a clip with its partners to right after it. The copy of the clip itself comes last. */
export function copyLinked(clips: Clip[], clip: Clip): Clip[] {
  const Link = clip.Link && crypto.randomUUID();
  const by = clip.Duration;
  return [...partners(clips, clip), clip].map((c) => ({
    ...c,
    Id: crypto.randomUUID(),
    Start: round(c.Start + by),
    ...(Link && { Link }),
  }));
}

export const removeLinked = (clips: Clip[], clip: Clip) =>
  clips.filter((c) => c.Id !== clip.Id && !(clip.Link && c.Link === clip.Link));

export const unlink = (clips: Clip[], clip: Clip) =>
  clips.map((c) => (clip.Link && c.Link === clip.Link ? { ...c, Link: '' } : c));

export const swapLinked = (clips: Clip[], first: Clip, second: Clip) =>
  swapClips(clips, first, second)
    .filter((c) => c.Id === first.Id || c.Id === second.Id)
    .reduce(follow, clips);

/** Dissolve a clip over the one before it. Its sound fades in with it. */
export function dissolveLinked(clips: Clip[], clip: Clip, previous: Clip): Clip[] {
  const incoming = dissolve(clip, previous);
  const moved = follow(clips, incoming).map((c) =>
    clip.Link && c.Link === clip.Link
      ? {
          ...c,
          FadeIn: incoming.FadeIn,
          FadeOut: Math.min(c.FadeOut, c.Duration - incoming.FadeIn),
        }
      : c
  );
  // The later clip of a track is drawn over the earlier one.
  return [...moved.filter((c) => c.Id !== clip.Id), moved.find((c) => c.Id === clip.Id)!];
}

/** How loud a YouTube video plays while this clip shows it: the sound clips that match it. */
export function loudness(clips: Clip[], clip: Clip, level: (c: Clip) => number) {
  const shift = clip.Offset - clip.Start;
  return clips
    .filter(
      (c) =>
        c.AssetId === clip.AssetId &&
        c.Part !== 'video' &&
        Math.abs(c.Offset - c.Start - shift) < 0.05
    )
    .reduce((sum, c) => sum + c.Volume * level(c), 0);
}
