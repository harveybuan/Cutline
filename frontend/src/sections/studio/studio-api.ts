import type { Asset, Project } from './types';

import { invoke, isTauri, convertFileSrc } from '@tauri-apps/api/core';

export const desktop = () => typeof window !== 'undefined' && isTauri();
export const media = (s?: string) => (s ? convertFileSrc(s) : '');
export const call = <T = void>(cmd: string, args: Record<string, unknown> = {}) =>
  desktop()
    ? invoke<T>(cmd, args)
    : Promise.reject(new Error('Open Cutline on your Mac to use this feature.'));
export type Receipt = { Id: string; Path: string };
export type Imported = { Asset: Asset; Path: string };
export type Summary = { Id: string; Name: string; Updated: number };
export type Loaded = { Project: Project; Paths: Record<string, string> };
/** What opening a project file led to: a project, or a newer version here to choose from. */
export type Opened = { Id?: string; Path: string; Name: string; Updated: number; Saved: number };
export type Channel = { Id: string; Name: string };
export type Publish = {
  channelId: string;
  title: string;
  description: string;
  privacy: string;
  madeForKids: boolean;
};
export type Status = { Stage: string; Percent: number };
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
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
