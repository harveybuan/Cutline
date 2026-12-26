// What is known about the files behind the pictures: the cover of a YouTube video that has no file
// yet, and which file an item shows now, so that a small picture of another file is never kept.
import { useEffect, useSyncExternalStore } from 'react';

import type { BinItem } from './engine-types';

import { ask, query, useEngine } from './engine';

type Video = { item: number; video: string; linked: boolean };
type Status = {
  item: number;
  path: string | null;
  status: string;
  identity: { fingerprint?: string; size?: number } | null;
};
let covers = new Map<number, string>();
/** Undefined until the files were read once. */
let stamps: Map<number, string> | undefined;
/** How often any file changed. Subclips do not say which file they are a part of. */
let changes = 0;
/** The sequences, which look different after every edit, and the revision they are at. */
let sequences = new Set<number>();
let revision: number | undefined;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const tell = () => listeners.forEach((fn) => fn());

export const coversOf = (videos: Video[]) =>
  new Map(
    videos
      .filter((v) => !v.linked && /^[\w-]{11}$/.test(v.video))
      .map((v) => [v.item, `https://i.ytimg.com/vi/${v.video}/mqdefault.jpg`])
  );
export const stampsOf = (files: Status[]) =>
  new Map(
    files.map((f) => [f.item, [f.path, f.status, f.identity?.fingerprint, f.identity?.size].join()])
  );
export const sequencesOf = (items: BinItem[]): number[] =>
  items.flatMap((i) => [
    ...(i.type === 'Sequence' ? [i.item] : []),
    ...sequencesOf(i.children ?? []),
  ]);
const same = <V>(a: Map<number, V>, b?: Map<number, V>) => [...a].join() === [...(b ?? [])].join();

/** Call once in the editor. */
export function useFiles() {
  const { state, project } = useEngine();
  useEffect(() => {
    let open = true;
    Promise.all([ask<Video[]>('youtube'), query<Status[]>('media.status')])
      .then(([videos, files]) => {
        if (!open) return;
        const next = { covers: coversOf(videos), stamps: stampsOf(files) };
        const unchanged = stamps && same(next.stamps, stamps);
        if (stamps && !unchanged) changes += 1;
        const quiet = unchanged && same(next.covers, covers);
        ({ covers, stamps } = next);
        sequences = new Set(sequencesOf(project?.root.children ?? []));
        revision = state?.revision;
        if (!quiet || sequences.size) tell();
      })
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [state?.revision, state?.path, project]);
}
/** Files were written anew by another program. */
export function filesChanged() {
  changes += 1;
  tell();
}
/** The cover of an item, if it still plays from YouTube. */
export const useCover = (item?: number) =>
  useSyncExternalStore(
    subscribe,
    () => covers.get(item ?? -1),
    () => undefined
  );
/** Changes with what an item shows. Undefined while that is not known yet. */
export const stampOf = (item: number) =>
  stamps &&
  (sequences.has(item)
    ? `${EDITED}${revision}.${changes}`
    : `${changes}:${stamps.get(item) ?? ''}`);
const EDITED = 'edit ';
export const useStamp = (item: number) =>
  useSyncExternalStore(
    subscribe,
    () => stampOf(item),
    () => undefined
  );
/** Whether the picture from before is of something else now. An edited sequence only grew old. */
export const isOther = (before?: string, now?: string) =>
  before !== undefined && before !== now && !now?.startsWith(EDITED);
