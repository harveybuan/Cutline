// Runs the tool calls of an agent, one at a time, on the same project the user is looking at.
import type { Args } from './agent-edits';
import type { Mode } from '../editor/editor-preview';
import type { EditorClock } from '../editor/editor-clock';
import type { Clip, Asset, Project } from '../studio/types';
import type { Receipt, Imported } from '../studio/studio-api';
import type { Playback } from '../discovery/view/youtube-browser';

import { useRef, useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';

import { chooseSite } from '../live/live';
import { counted } from '../studio/freeze';
import { LIVE, performLive } from './agent-live';
import { projectEnd } from '../editor/editor-timeline';
import { addVideo } from '../pro/pro-youtube';
import { performFull } from '../pro/pro-agent';
import { call, desktop, errorText, importFile } from '../studio/studio-api';
import { addYouTube, needOriginals, prepareRender } from '../studio/project';
import { need, words, number, clipOut, describe, applyEdit } from './agent-edits';

type Host = {
  project: () => Project;
  paths: Record<string, string>;
  clock: EditorClock;
  /** A dialog is open, so the user is in the middle of something. */
  waiting: boolean;
  busy: string;
  setBusy: (label: string) => void;
  setMode: (mode: Mode) => void;
  edit: (next: Project) => void;
  restore: (forward: boolean) => boolean;
  receive: (file: Imported) => void;
  /** Adds a clip of a live recording and leaves the stream on the stage. */
  takeClip: (path: string) => Promise<string>;
  reconnect: (file: Imported) => void;
  link: (file: Imported, shift: number) => void;
  note: (message: string) => void;
  /** The full editor is open. */
  full: boolean;
  openFull: () => Promise<void>;
  undoFull: (forward: boolean) => Promise<unknown>;
  exportFull: (format: string, rangeOnly: boolean) => Promise<string>;
  playFull: (action: string, time?: number) => Promise<void>;
  /** Saves the open project and starts an empty one. */
  startNew: () => Promise<void>;
};
type Found = { Id: string; Title: string; Channel: string; Length: string };
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until<T>(
  seconds: number,
  read: () => Promise<T | undefined>
): Promise<T | undefined> {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const value = await read();
    if (value !== undefined) return value;
    await pause(300);
  }
  return undefined;
}

export function useAgentTools(host: Host) {
  const latest = useRef(host);
  latest.current = host;
  useEffect(() => {
    if (!desktop()) return undefined;
    let queue = Promise.resolve();
    const unsub = listen<{ Id: number; Tool: string; Args: Args }>('agent-call', ({ payload }) => {
      queue = queue.then(async () => {
        let ok = true;
        let value: unknown;
        try {
          // An update waits for a tool at work, and none starts while one installs.
          value = await counted(() => perform(() => latest.current, payload.Tool, payload.Args));
        } catch (e) {
          ok = false;
          value = errorText(e);
        }
        await call('agent_reply', { id: payload.Id, ok, value: value ?? 'Done.' }).catch(() => {});
        // Let the page draw this edit before the next one reads the project.
        await pause(20);
      });
    });
    return () => {
      unsub.then((f) => f()).catch(() => {});
    };
  }, []);
}

/** Draw an agent's SVG. As an image it can run no scripts and load nothing from outside. */
async function paint(svg: string, width: number, height: number): Promise<string> {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  try {
    await image.decode();
  } catch {
    throw Error('The svg is not valid. It needs xmlns="http://www.w3.org/2000/svg" and a viewBox.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL('image/png').split(',')[1];
}
/** Bring up the browsing view and take it somewhere. It may still be starting. */
export async function browse(
  host: Pick<Host, 'setMode'>,
  target: { video?: string; query?: string; time?: number }
) {
  chooseSite('youtube');
  host.setMode('youtube');
  let reason = 'YouTube did not open.';
  const id = await until(12, async () => {
    try {
      return {
        id: await call<string | null>('browser_open', {
          video: target.video ?? null,
          query: target.query ?? null,
          time: target.time ?? 0,
        }),
      };
    } catch (e) {
      reason = errorText(e);
      if (!reason.includes('not open yet')) throw e;
      return undefined;
    }
  });
  if (!id) throw Error(reason);
  return id.id;
}
async function openVideo(host: Host, video: string, time: number): Promise<Playback> {
  const id = await browse(host, { video, time });
  let untitled = 0;
  const state = await until(45, async () => {
    const now = await call<Playback | null>('browser_state').catch(() => null);
    if (!now || now.Id !== id || !now.Duration || now.Ad) return undefined;
    // The title arrives after the player. Until then the page is just called YouTube.
    untitled += 1;
    return (now.Title && now.Title !== 'YouTube') || untitled > 15 ? now : undefined;
  });
  if (!state)
    throw Error('The video did not load. It may be private, removed or showing a long ad.');
  return state;
}
const shown = (v: Playback) => ({
  video: v.Id,
  title: v.Title,
  time: v.Time,
  duration: v.Duration,
  playing: v.Playing,
});

const FULL = [
  'get_full_edit',
  'find_commands',
  'run_commands',
  'look_at_edit',
  'list_looks',
  'apply_look',
  'find_subjects',
  'mask_object',
  'track_object',
  'attach_to_object',
  'vectorize',
  'rasterize',
  'upscale_clip',
  'restore_editable',
];
/** Tools that do not touch the simple edit, so they work the same in both editors. */
const SHARED = ['search_youtube', 'open_youtube', 'get_youtube_state', 'new_project'];

/** The tools that mean the same thing in the full editor. */
async function performInFull(host: Host, tool: string, args: Args): Promise<unknown> {
  switch (tool) {
    case 'undo':
    case 'redo':
      if (!(await host.undoFull(tool === 'redo'))) throw Error('Nothing to ' + tool + '.');
      return undefined;
    case 'playback':
      if (!['play', 'pause', 'seek'].includes(String(args.action)))
        throw Error('action must be play, pause or seek.');
      return host.playFull(String(args.action), number(args, 'time', 0, 86400));
    case 'export_edit': {
      const file = await host.exportFull(String(args.format), !!args.range_only);
      host.note('Exported to ' + file);
      return { file };
    }
    case 'add_youtube_clip': {
      const start = need(args, 'start', 0, 86400);
      const end = need(args, 'end', 0, 86400);
      if (end - start < 0.05) throw Error('end must be after start.');
      const source = await openVideo(host, words(args, 'video', 300), start);
      await call('browser_action', { action: 'pause' }).catch(() => {});
      if (end > source.Duration + 0.5)
        throw Error('The video is only ' + source.Duration + ' seconds long.');
      if (!(await addVideo(source, start, end))) throw Error('The clip could not be added.');
      return 'Added at the end of the edit. Call get_full_edit for its clip ids.';
    }
    default:
      throw Error(
        'The full editor is open, and ' +
          tool +
          ' works on the simple edit. Use find_commands and run_commands.'
      );
  }
}

async function perform(get: () => Host, tool: string, args: Args): Promise<unknown> {
  const host = get();
  const p = host.project();
  const usable = (a: Asset) => !!get().paths[a.Id];
  const reading = [
    'get_project',
    'get_youtube_state',
    'get_full_edit',
    'find_commands',
    'list_looks',
  ].includes(tool);
  // Watching a stream goes on while the user has a dialog open, and is the same in both editors.
  if (LIVE.includes(tool))
    return performLive(tool, args, (path) =>
      exclusive(get, 'Importing', () => get().takeClip(path))
    );
  if (host.waiting && !reading)
    throw Error('The user has a dialog open in Cutline. Ask them to close it, then try again.');

  if (tool === 'open_full_editor') {
    await host.openFull();
    return performFull('get_full_edit', {});
  }
  if (FULL.includes(tool)) {
    if (!host.full) throw Error('Call open_full_editor first.');
    return performFull(tool, args);
  }
  if (host.full && tool === 'get_project') return performFull('get_full_edit', {});
  if (host.full && !SHARED.includes(tool)) return performInFull(host, tool, args);

  const edited = applyEdit(p, tool, args);
  if (edited) {
    host.setMode('edit');
    host.edit(edited);
    const before = new Set<Clip>(p.Clips);
    const kept = new Set(edited.Clips.map((c) => c.Id));
    const removed = p.Clips.filter((c) => !kept.has(c.Id)).map((c) => c.Id);
    return {
      changed: edited.Clips.filter((c) => !before.has(c)).map(clipOut),
      ...(removed.length && { removed }),
      clips: edited.Clips.length,
      duration: projectEnd(edited.Clips),
    };
  }
  switch (tool) {
    case 'get_project':
      return describe(p, host.clock.read(), usable);
    case 'undo':
    case 'redo':
      if (!host.restore(tool === 'redo')) throw Error('Nothing to ' + tool + '.');
      return undefined;
    case 'playback': {
      const end = projectEnd(p.Clips);
      if (!end) throw Error('The timeline is empty.');
      host.setMode('edit');
      const time = number(args, 'time', 0, end);
      if (args.action === 'pause') host.clock.stop();
      else if (args.action === 'seek') host.clock.seek(need(args, 'time', 0, end));
      else if (args.action === 'play') {
        if (time !== undefined) host.clock.seek(time);
        host.clock.play(end);
      } else throw Error('action must be play, pause or seek.');
      return undefined;
    }
    case 'search_youtube': {
      const query = words(args, 'query', 300).trim();
      await browse(host, { query });
      const found = await until(20, async () => {
        const items = await call<Found[]>('browser_results', { query }).catch(() => []);
        return items.length ? items : undefined;
      });
      if (!found) throw Error('No results appeared. Try other words or check the connection.');
      return found.map((f) => ({
        video: f.Id,
        title: f.Title,
        channel: f.Channel,
        length: f.Length,
      }));
    }
    case 'open_youtube':
      return shown(
        await openVideo(host, words(args, 'video', 300), number(args, 'time', 0, 86400) ?? 0)
      );
    case 'get_youtube_state': {
      const now = await call<Playback | null>('browser_state').catch(() => null);
      return now ? { ...shown(now), ad_playing: now.Ad } : 'No YouTube video is open.';
    }
    case 'add_youtube_clip': {
      const start = need(args, 'start', 0, 86400);
      const end = need(args, 'end', 0, 86400);
      if (end - start < 0.05) throw Error('end must be after start.');
      const video = words(args, 'video', 300);
      const known = p.Assets.find((a) => a.YouTube && a.YouTube === video);
      const source = known
        ? { Id: video, Title: known.Name, Duration: known.Duration }
        : await openVideo(host, video, start);
      if (!known) await call('browser_action', { action: 'pause' }).catch(() => {});
      if (!known && end > source.Duration + 0.5)
        throw Error('The video is only ' + source.Duration + ' seconds long.');
      // Opening a video takes a while. Build on whatever the user did meanwhile.
      const current = get().project();
      const added = addYouTube(current, source, start, end);
      const clip = added.Clips.at(-1)!;
      const placed = applyEdit(added, 'update_clip', {
        ...args,
        id: clip.Id,
        start: args.at,
      })!;
      get().edit(placed);
      return { added: clipOut(placed.Clips.at(-1)!), title: source.Title };
    }
    case 'new_project': {
      await host.startNew();
      await pause(60);
      const next = applyEdit(get().project(), 'set_project', args)!;
      get().edit(next);
      return { name: next.Name, canvas: { width: next.Width, height: next.Height } };
    }
    case 'create_graphic': {
      const svg = words(args, 'svg', 100000);
      const width = Math.round(number(args, 'width', 2, 4096) ?? p.Width);
      const height = Math.round(number(args, 'height', 2, 4096) ?? p.Height);
      const name = words(args, 'name', 80).trim();
      const data = await paint(svg, width, height);
      const file = await exclusive(get, 'Importing', async () =>
        importFile(undefined, undefined, await call<string>('save_graphic', { data }))
      );
      const asset = { ...file.Asset, Name: name };
      const current = get().project();
      const next = applyEdit({ ...current, Assets: [...current.Assets, asset] }, 'add_clip', {
        ...args,
        source_id: asset.Id,
      })!;
      get().reconnect({ ...file, Asset: asset });
      get().setMode('edit');
      get().edit(next);
      return { source_id: asset.Id, added: clipOut(next.Clips.at(-1)!) };
    }
    case 'import_file': {
      const file = await exclusive(get, 'Importing', () =>
        importFile(undefined, undefined, words(args, 'path', 1024))
      );
      get().receive(file);
      return { source_id: file.Asset.Id, name: file.Asset.Name, duration: file.Asset.Duration };
    }
    case 'link_original': {
      const asset = p.Assets.find((a) => a.Id === args.source_id);
      if (!asset?.YouTube) throw Error('source_id must be a YouTube source from get_project.');
      const shift = number(args, 'shift', -86400, 86400);
      const file = await exclusive(get, 'Importing', () =>
        importFile(undefined, asset, words(args, 'path', 1024))
      );
      if (asset.Linked && file.Asset.Linked) {
        get().reconnect(file);
        return 'Reconnected.';
      }
      const gap = file.Asset.Duration - asset.Duration;
      if (shift === undefined && Math.abs(gap) > 1.5)
        throw Error(
          'The file is ' +
            gap.toFixed(1) +
            ' seconds longer than the YouTube video, so the same ' +
            'moment may fall at another time. Ask the user how many seconds later it comes in the ' +
            'file, then call this again with shift.'
        );
      get().link(file, shift ?? 0);
      return 'Linked. Its clips can now be exported.';
    }
    case 'export_edit': {
      const format = String(args.format);
      if (!['mp4', 'mp3'].includes(format)) throw Error('format must be mp4 or mp3.');
      if (!p.Clips.length) throw Error('The timeline is empty.');
      const missing = needOriginals(p, host.paths);
      if (missing.length)
        throw Error(
          'These YouTube sources still need the original file from the user: ' +
            missing.map((a) => a.Name + ' (source_id ' + a.Id + ')').join('; ')
        );
      const cut = prepareRender(p, args.range_only ? 'selection' : 'timeline');
      const file = await exclusive(get, 'Rendering', () =>
        call<Receipt>('export_media', { project: cut, format, auto: true })
      );
      get().note('Exported to ' + file.Path);
      return { file: file.Path };
    }
    default:
      throw Error('Unknown tool.');
  }
}
async function exclusive<T>(get: () => Host, label: string, work: () => Promise<T>): Promise<T> {
  if (get().busy) throw Error('Cutline is busy: ' + get().busy + '. Try again shortly.');
  get().setBusy(label);
  try {
    return await work();
  } finally {
    get().setBusy('');
  }
}
