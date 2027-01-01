import type { Asset, Project } from './types';

import { invoke, isTauri, convertFileSrc } from '@tauri-apps/api/core';

import { onZoom, appearance } from '../../ui/appearance';

export const desktop = () => typeof window !== 'undefined' && isTauri();
export const media = (s?: string) => (s ? convertFileSrc(s) : '');
export const call = <T = void>(cmd: string, args: Record<string, unknown> = {}) =>
  desktop()
    ? invoke<T>(cmd, args)
    : Promise.reject(new Error('Open Cutline on your Mac to use this feature.'));
/** A place on the page as the window counts it, which differs once the interface is bigger. */
export const inWindow = <T extends object>(box: T): T => {
  const { zoom } = appearance();
  return Object.fromEntries(
    Object.entries(box).map(([key, value]) => [key, (value as number) * zoom])
  ) as T;
};
/** A place in the window as the page counts it. `top` is where the page begins there. */
export const onPage = ({ x, y }: { x: number; y: number }, top: number) => {
  const { zoom } = appearance();
  return { x: x / zoom, y: (y - top) / zoom };
};
onZoom((factor) => {
  if (desktop()) return call('zoom', { factor });
  document.documentElement.style.setProperty('zoom', String(factor));
  return undefined;
});
export type Receipt = { Id: string; Path: string };
export type Imported = { Asset: Asset; Path: string };
export type Summary = { Id: string; Name: string; Updated: number };
/** Originals that are where they were and did not change, and copies for those the page cannot show. */
export type Originals = { Paths: Record<string, string>; Previews: Record<string, string> };
/** What opening a project file led to: a project, or a newer version here to choose from. */
export type Opened = {
  Id?: string;
  /** Where the file keeps a full edit that is not on this Mac yet. */
  Edit?: string;
  Path: string;
  Name: string;
  Updated: number;
  Saved: number;
};
export type Channel = { Id: string; Name: string };
export type Publish = {
  channelId: string;
  title: string;
  description: string;
  privacy: string;
  madeForKids: boolean;
};
export type Status = { Stage: string; Percent: number | null };
export type Credentials = { Upload: boolean };
export const projects = <T = void>(action: string, id = '', doc?: Project) =>
  call<T>('projects', { action, id, doc: doc ?? null });
export const settings = (update?: { client: string; secret: string }, reset = false) =>
  call<Credentials>('credentials', { update: update ?? null, reset });
export const channel = (action = 'current') => call<Channel | null>('channel', { action });
export const upload = (id: string, s: Publish) =>
  call<string>('publish', {
    id,
    settings: {
      ChannelId: s.channelId,
      Title: s.title,
      Description: s.description,
      Privacy: s.privacy,
      MadeForKids: s.madeForKids,
    },
  });
export const importFile = (link?: string, replace?: Asset, path?: string) =>
  call<Imported>('import_media', {
    link: link || null,
    path: path ?? null,
    replace: replace ?? null,
  });
/** Whether the page really gets a picture out of a video file. What a file says about itself, or that
 * its sound plays, does not tell. One that takes very long is better shown from a copy, too. */
export const shows = (path: string, patience = 20000) =>
  new Promise<boolean>((resolve) => {
    const video = document.createElement('video');
    const end = (good: boolean) => {
      clearTimeout(timer);
      video.onloadeddata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      resolve(good);
    };
    const timer = setTimeout(() => end(false), patience);
    video.onloadeddata = () => end(video.videoWidth > 0);
    video.onerror = () => end(false);
    video.muted = true;
    video.preload = 'auto';
    video.src = media(path);
  });
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
