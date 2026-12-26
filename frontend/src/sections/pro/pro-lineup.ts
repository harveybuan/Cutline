// Which YouTube video without a file is shown at a time, and which one comes after it.
import type { Clip, Asset } from '../studio/types';
import type { Segment, Sequence } from './engine-types';

import { seconds } from './engine-types';

export type Video = { item: number; video: string; name: string; shift: number; linked: boolean };
export type Waiting = { clip: Segment; video: Video };

export function lineUp(
  sequence: Pick<Sequence, 'video'> | undefined,
  videos: Video[],
  time: number
): { now?: Waiting; next?: Waiting } {
  const missing = new Map(videos.filter((v) => !v.linked).map((v) => [v.item, v]));
  // Later tracks are drawn above, so the last one that fits is the one that is seen.
  const all = (sequence?.video ?? [])
    .filter((track) => track.enabled)
    .flatMap((track) => track.items)
    .filter((clip) => clip.enabled && missing.has(clip.item))
    .map((clip): Waiting => ({ clip, video: missing.get(clip.item)! }));
  const now = all.findLast(
    ({ clip }) => seconds(clip.start) <= time + 1e-6 && time < seconds(clip.end) - 1e-6
  );
  const later = all.filter(({ clip }) => clip !== now?.clip && seconds(clip.start) > time);
  later.sort((a, b) => a.clip.start - b.clip.start);
  return { now, next: later[0] };
}

export type Area = { left: number; top: number; width: number; height: number };
/** The part of one area that lies in another. */
export function overlap(a: Area, b: Area): Area | undefined {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : undefined;
}

/** A clip as the simple editor's player knows it. */
export const asClip = ({ clip, video }: Waiting): { clip: Clip; asset: Asset } => ({
  clip: {
    Id: String(clip.clip),
    AssetId: String(clip.item),
    Track: 0,
    Start: seconds(clip.start),
    Offset: seconds(clip.sourceIn),
    Duration: seconds(clip.duration),
    Volume: 1,
    FadeIn: 0,
    FadeOut: 0,
    X: 0.5,
    Y: 0.5,
    Scale: 1,
    Text: '',
    Color: '#ffffff',
    FontSize: 64,
  },
  asset: {
    Id: String(clip.item),
    Name: video.name,
    Duration: 0,
    Width: 1920,
    Height: 1080,
    HasAudio: true,
    Peaks: [],
    YouTube: video.video,
    Shift: video.shift,
  },
});
