// The page's side of the editing engine. One store holds what the engine last said, and every
// panel reads from it. Panels never keep their own copy of the edit.
import type { State, Command, Sequence, EffectInfo, ClipDetail, ProjectView } from './engine-types';

import { listen } from '@tauri-apps/api/event';
import { useRef, useState, useEffect, useSyncExternalStore } from 'react';

import { pref } from './pro-prefs';
import { SHUT, frozen } from '../studio/freeze';
import { TICKS } from './engine-types';
import { call, desktop, errorText } from '../studio/studio-api';

type Input = Record<string, unknown>;
type Notice = { message: string; error: boolean; at: number };
export type Snapshot = {
  /** Undefined until an edit is open. */
  state?: State;
  sequence?: Sequence;
  project?: ProjectView;
  playing: boolean;
  /** The microphone is on, or about to be. Nothing but the user may stop playback then. */
  taking?: boolean;
  /** Only the export window shows the edit now, so no YouTube player may join in. */
  previewing?: boolean;
  /** Seconds. Where the voice recording begins, after its countdown. */
  recordAt?: number;
  notice?: Notice;
  /** The engine stopped by itself. */
  gone: boolean;
};

let snapshot: Snapshot = { playing: false, gone: false };
const listeners = new Set<() => void>();
const put = (change: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...change };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const read = () => snapshot;
export const setPreviewing = (previewing: boolean) => put({ previewing });
export const useEngine = () => useSyncExternalStore(subscribe, read, read);
export const notify = (message: string, error = false) =>
  put({ notice: { message, error, at: Date.now() } });
export const dismiss = () => put({ notice: undefined });

/** Requests that change the edit, export or record. Saving what there is goes another way. */
const NEW = [
  'group',
  'adopt',
  'restore',
  'recover',
  'unpack',
  'youtube.add',
  'youtube.original',
  'library.apply',
  'object.mask',
  'object.follow',
  'object.attach',
  'object.center',
  'shapes.make',
  'shapes.save',
  'raster.start',
  'upscale.start',
  'clip.restore',
  'export',
  'record',
];
export const ask = <T>(method: string, params: Input = {}) => {
  if (frozen() && NEW.includes(method)) return Promise.reject<T>(Error(SHUT));
  followEngine();
  return call<T>('engine', { method, params });
};

let refreshing = false;
let stale = false;
/** Read the edit again. Calls that arrive meanwhile lead to one more read, not to many. */
export async function refresh() {
  if (refreshing) {
    stale = true;
    return;
  }
  refreshing = true;
  try {
    do {
      stale = false;
      const [state, sequence, project] = await Promise.all([
        ask<State>('state'),
        query<Sequence>('sequence.inspect').catch(() => undefined),
        query<ProjectView>('project.inspect'),
      ]);
      put({ state, sequence, project });
    } while (stale);
  } finally {
    refreshing = false;
  }
}
/** Ask something that changes nothing. */
export const query = async <T>(command: string, input: Input = {}) =>
  (await ask<{ result: T }>('run', { command, input })).result;

export type Mismatch = { clip: string; sequence: string };
/** Asks the user whether an empty sequence takes the settings of its first clip. */
let askMatch: ((found: Mismatch) => Promise<boolean | undefined>) | undefined;
export const setMatchQuestion = (question: typeof askMatch) => {
  askMatch = question;
};
const PLACES = ['timeline.place', 'source.insert', 'source.overwrite'];

/** Whether a delete has nothing at all to act on. Captions and edit points are selections, too. */
const nothingSelected = async () => {
  type Chosen = Record<
    'selection' | 'caption_selection' | 'transition_selection' | 'edit_points',
    unknown[]
  > & { gap_selection: unknown };
  const now = await query<Chosen>('state.inspect');
  return !(
    now.selection.length ||
    now.caption_selection.length ||
    now.transition_selection.length ||
    now.edit_points.length ||
    now.gap_selection
  );
};
/** Play what was rendered as soon as it is ready, unless the user went on with something else. */
async function playRendered(id?: number) {
  if (!pref('timeline.playAfterRendering', true)) return;
  type Job = { id: number; finished: boolean; result: { error?: string } | null };
  const { state } = snapshot;
  for (;;) {
    const jobs = await query<Job[]>('jobs.list').catch(() => []);
    const last = jobs.find((job) => job.id === id);
    if (snapshot.state?.revision !== state?.revision || snapshot.playing) return;
    if (!last || last.result?.error) return;
    if (last.finished) break;
    await new Promise((next) => setTimeout(next, 300));
  }
  const from = (snapshot.sequence?.in ?? 0) / TICKS;
  await play({ at: from });
}

/** Run a command. A refusal is shown to the user and comes back as undefined. */
export async function run<T = Input>(command: string, input: Input = {}): Promise<T | undefined> {
  if (frozen()) {
    notify(SHUT, true);
    return undefined;
  }
  try {
    if (PLACES.includes(command) && input.matchSequence === undefined && askMatch) {
      const [item] = (input.items as number[] | undefined) ?? [input.item];
      const found = await ask<Mismatch | null>('mismatch', item ? { item } : {});
      if (found) {
        const match = await askMatch(found);
        // The question was closed without an answer, so nothing is placed.
        if (match === undefined) return undefined;
        return await run<T>(command, { ...input, matchSequence: match });
      }
    }
    if (
      command === 'edit.rippleDelete' &&
      !Object.keys(input).length &&
      pref('timeline.rippleDeleteClipUnderPlayhead', false) &&
      (await nothingSelected())
    )
      await ask('run', { command: 'timeline.selectClipAtPlayhead', input: {} });
    const { result, state } = await ask<{ result: T; state: State }>('run', { command, input });
    put({ state });
    await refresh();
    if (command.startsWith('sequence.render'))
      void playRendered((result as { job?: number } | null)?.job);
    return result;
  } catch (e) {
    notify(plain(errorText(e)), true);
    return undefined;
  }
}
/** A request of Cutline's own that changes the edit. A refusal is shown to the user. */
export async function change<T = Input>(method: string, params: Input): Promise<T | undefined> {
  try {
    const { result, state } = await ask<{ result: T; state: State }>(method, params);
    put({ state });
    await refresh();
    return result;
  } catch (e) {
    notify(plain(errorText(e)), true);
    return undefined;
  }
}
/** Run several commands as one undo step. If one is refused, none of them happen. */
export async function group(label: string, steps: { command: string; input?: Input }[]) {
  try {
    const { results, state } = await ask<{ results: unknown[]; state: State }>('group', {
      label,
      steps,
    });
    put({ state });
    await refresh();
    return results;
  } catch (e) {
    notify(plain(errorText(e)), true);
    return undefined;
  }
}
/** Refusals name the command in code. People only need the reason. */
export const plain = (text: string) => {
  const reason = text.replace(
    /^(?:(?:command `[^`]+` is not available right now|edit failed|this edit would break sync): )+/,
    ''
  );
  return reason.charAt(0).toUpperCase() + reason.slice(1);
};

let playhead = 0;
const movers = new Set<() => void>();
const move = (time: number) => {
  playhead = time;
  movers.forEach((fn) => fn());
};
const follow = (fn: () => void) => {
  movers.add(fn);
  return () => {
    movers.delete(fn);
  };
};
export const readPlayhead = () => playhead;
/** Seconds. Changes with every frame while playing, so use it in small components only. */
export const usePlayhead = () => useSyncExternalStore(follow, readPlayhead, readPlayhead);

/** The size the monitor needs, as a part of the sequence size. */
let scale = 0.5;
let wanted: number | undefined;
let seeking = false;
export const setScale = (next: number) => {
  if (Math.abs(next - scale) < 0.01) return;
  scale = next;
  seek(playhead);
};
/** Go to a time in seconds. While dragging only the newest place is drawn. */
export async function seek(time: number) {
  move(Math.max(0, time));
  wanted = playhead;
  if (snapshot.playing) {
    ended = undefined;
    put({ playing: false });
    await ask('pause').catch(() => {});
  }
  if (seeking) return;
  seeking = true;
  while (wanted !== undefined) {
    const next: number = wanted;
    wanted = undefined;
    await ask('frame', { seconds: next, scale }).catch(() => {});
  }
  seeking = false;
}
/** Show the edit without its grades on the first side of the monitor, up to `at` of 0 to 1. */
export async function showBefore(at?: number) {
  await ask('before', { at }).catch(() => {});
  if (!snapshot.playing) await seek(playhead);
}
/** The size to draw while playing, when it is not the size of the still picture. */
let playScale: number | undefined;
export const setPlayScale = (next: number) => {
  playScale = next;
};
/** The part ordinary playback comes round in while the loop switch is on. */
let loopSpan: (() => [number, number] | undefined) | undefined;
export const setLoopSpan = (next: typeof loopSpan) => {
  loopSpan = next;
};
/** What follows when playback gets to its end by itself. Pausing forgets it. */
let ended: (() => unknown) | undefined;
type Playing = Parameters<typeof play>[0];
let last: Playing;
/** How fast the edit plays, or played last. */
export const speedNow = () => last?.speed ?? 1;
/** Go on after an interruption: the same part at the same speed, from the playhead. */
export const resume = () => play({ ...last, at: undefined });
export async function play(
  options: {
    speed?: number;
    from?: number;
    to?: number;
    loop?: boolean;
    /** Move the playhead here first. */
    at?: number;
    ended?: () => unknown;
  } = {}
) {
  if (
    (options.speed ?? 1) > 0 &&
    options.at === undefined &&
    options.from === undefined &&
    options.to === undefined &&
    !loopSpan?.() &&
    playhead >= (snapshot.state?.duration ?? Infinity) - 0.02 &&
    !pref('timeline.returnToBeginning', true)
  )
    return;
  last = options;
  const { at, ended: after, ...sent } = options;
  const forwards = (sent.speed ?? 1) > 0;
  const ordinary = !after && !sent.loop && sent.from === undefined && sent.to === undefined;
  const span = ordinary && forwards ? loopSpan?.() : undefined;
  let start = at;
  if (span) {
    sent.to = span[1];
    // Standing at the end, it starts again at the beginning.
    if (start === undefined && playhead >= span[1] - 0.001) start = span[0];
  }
  ended = after ?? (span && (() => play({ speed: sent.speed, at: span[0] })));
  try {
    put({ playing: true });
    const size = playScale ?? scale;
    // The engine plays from the playhead, at the size of the last picture it was asked for.
    if (start !== undefined || Math.abs(size - scale) >= 0.01) {
      scale = size;
      if (start !== undefined) move(start);
      await ask('frame', { seconds: playhead, scale });
    }
    await ask('play', sent);
  } catch (e) {
    ended = undefined;
    put({ playing: false });
    notify(plain(errorText(e)), true);
  }
}
export async function pause() {
  ended = undefined;
  put({ playing: false, taking: false });
  const recorded = snapshot.state?.recording;
  await ask('pause').catch(() => {});
  if (recorded) await refresh();
}
/** Record the microphone from the playhead while the edit plays. Pausing puts it on its track. */
export async function record() {
  if (snapshot.state?.recording) return pause();
  await pause();
  put({ taking: true });
  try {
    const { recordStart } = await ask<{ recordStart: number }>('record');
    put({ playing: true, recordAt: recordStart / TICKS });
    await refresh();
  } catch (e) {
    put({ taking: false });
    notify(plain(errorText(e)), true);
  }
}
export const toggle = () => (snapshot.playing ? pause() : play());

/** Named `export`, because messages with an `id` are answers. */
type Delivered = { export: number; path?: string; error?: string };
const waiting = new Map<number, (done: Delivered) => void>();
const early = new Map<number, Delivered>();
/** How many times the engine has stopped. What was begun before that has no end. */
let stops = 0;
const settle = (done: Delivered) => {
  const tell = waiting.get(done.export);
  if (tell) tell(done);
  // A short export can be ready before its number has arrived here.
  else early.set(done.export, done);
};
/**
 * Export the open sequence. A file at `path` is replaced only when `settings.agreed` is its mark;
 * otherwise the export goes beside it. `started` gets its number in the queue. Resolves with the
 * finished file.
 */
export async function exportTo(path: string, settings: Input, started?: (id: number) => void) {
  const before = stops;
  const { id } = await ask<{ id: number }>('export', { ...settings, path });
  // It can also stop between its answer and this line.
  if (before !== stops) throw Error(STOPPED);
  started?.(id);
  const done =
    early.get(id) ?? (await new Promise<Delivered>((tell) => void waiting.set(id, tell)));
  waiting.delete(id);
  early.delete(id);
  if (!done.path) throw Error(done.error === 'cancelled' ? 'Cancelled' : done.error);
  return done.path;
}

/** Decibels of each channel, by track id, while the edit plays. */
type Levels = {
  strips: Record<string, number[]>;
  loudness: Record<'momentary' | 'shortTerm' | 'integrated' | 'truePeak', number | null> | null;
  /** The microphone, one level for each channel. Empty when it does not record. */
  input?: number[];
};
/** The id of what is heard in the end. */
export const MIX = '18446744073709551615';
let levels: Levels = { strips: {}, loudness: null };
const hearers = new Set<() => void>();
const hear = (fn: () => void) => {
  hearers.add(fn);
  return () => {
    hearers.delete(fn);
  };
};
const readLevels = () => levels;
/** Changes with every frame while playing, so use it in small components only. */
export const useLevels = () => useSyncExternalStore(hear, readLevels, readLevels);

/**
 * The engine's own messages. They are followed from the first request until the app closes, because
 * an export can finish or the engine can stop while the simple editor is open.
 */
let following = false;
function followEngine() {
  if (following || !desktop()) return;
  following = true;
  listen<{ event: string; [key: string]: unknown }>('engine', ({ payload }) => {
    if (payload.event === 'changed') void refresh().catch(() => {});
    if (payload.event === 'levels') {
      levels = payload as unknown as Levels;
      hearers.forEach((fn) => fn());
    }
    if (payload.event === 'stopped') {
      put({ playing: false, taking: false });
      move(payload.seconds as number);
      const next = ended;
      ended = undefined;
      next?.();
      void refresh().catch(() => {});
    }
    if (payload.event === 'exported') settle(payload as unknown as Delivered);
    if (payload.event === 'notice') notify(payload.message as string, payload.error as boolean);
    if (payload.event === 'gone') {
      put({ gone: true, playing: false });
      stops += 1;
      early.clear();
      for (const id of [...waiting.keys()]) settle({ export: id, error: STOPPED });
    }
    if (payload.event === 'ready') put({ gone: false });
  }).catch(() => {
    following = false;
  });
}
const STOPPED = 'The editing engine stopped before the export was finished. Export again.';

const viewers = new Set<(picture: ImageData) => void>();
/** Every picture of the edit as it comes, for a second place that shows it. */
export const onPicture = (fn: (picture: ImageData) => void) => {
  viewers.add(fn);
  return () => {
    viewers.delete(fn);
  };
};
/** Draw the engine's pictures on a canvas as they come. */
export function useMonitor() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let open = true;
    let last = 0;
    const loop = async () => {
      while (open) {
        const data = await call<ArrayBuffer>('engine_frame', { after: last }).catch(() => null);
        if (!data) await new Promise((next) => setTimeout(next, 500));
        if (!data?.byteLength || !open) continue;
        const head = new DataView(data);
        last = Number(head.getBigUint64(0, true));
        const [width, height] = [head.getUint32(8, true), head.getUint32(12, true)];
        if (snapshot.playing) move(head.getFloat64(16, true));
        const el = canvas.current;
        if (!el) continue;
        if (el.width !== width || el.height !== height) Object.assign(el, { width, height });
        const pixels = new Uint8ClampedArray(data, 32, width * height * 4);
        const picture = new ImageData(pixels, width, height);
        el.getContext('2d', { alpha: false })?.putImageData(picture, 0, 0);
        viewers.forEach((fn) => fn(picture));
      }
    };
    void loop();
    return () => {
      open = false;
    };
  }, []);
  return canvas;
}

/** Every command, with the reason when it cannot run. Read again whenever the edit changes. */
export function useCommands() {
  const { state } = useEngine();
  const [commands, set] = useState<Command[]>([]);
  useEffect(() => {
    let open = true;
    ask<Command[]>('commands')
      .then((list) => open && set(list))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [state?.revision, state?.playhead]);
  return commands;
}
let catalog: Promise<EffectInfo[]> | undefined;
/** Every effect and transition with its parameters. They never change while the app runs. */
export function useEffects() {
  const [effects, set] = useState<EffectInfo[]>([]);
  useEffect(() => {
    catalog ??= query<EffectInfo[]>('effects.list', { detail: true });
    catalog.then(set).catch(() => {
      catalog = undefined;
    });
  }, []);
  return effects;
}
/** One clip in full: effects, keyframes and its values at the playhead. */
export function useClip(clip?: number) {
  const { state, playing } = useEngine();
  const time = usePlayhead();
  const [detail, set] = useState<ClipDetail>();
  const at = playing ? 0 : time;
  useEffect(() => {
    let open = true;
    if (clip === undefined) set(undefined);
    else
      ask<ClipDetail>('clip', { clip })
        .then((next) => open && set(next))
        .catch(() => open && set(undefined));
    return () => {
      open = false;
    };
  }, [clip, state?.revision, at]);
  return detail;
}
/** Remembers the answers used last, and asks again for one that failed. */
export function remember<T>(most: number) {
  const known = new Map<string, Promise<T>>();
  return (key: string, read: () => Promise<T>) => {
    const found = known.get(key) ?? read();
    // The end of a map is what was added last.
    known.delete(key);
    known.set(key, found);
    found.catch(() => known.get(key) === found && known.delete(key));
    if (known.size > most) known.delete(known.keys().next().value!);
    return found;
  };
}
const graphs = remember<{ perSecond: number; peaks: Uint8Array }>(60);
/** How loud a file is over time, `perSecond` bytes for each second. */
export const graphOf = (item: number, stamp = '') =>
  graphs([snapshot.state?.path, item, stamp].join(':'), () =>
    ask<{ perSecond: number; data: string }>('graph', { item }).then(({ perSecond, data }) => ({
      perSecond,
      peaks: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
    }))
  );
type Shown = { url: string; width: number; height: number };
/** A picture of a file as an image address. In a subclip, `time` is that of the whole file. */
export const pictureOf = (item: number, time: number, width = 160) =>
  ask<Shown>('picture', { item, seconds: time, width });
/** The same with the time counted from where the item itself begins. */
export const pictureWithin = (item: number, time: number) =>
  ask<Shown>('picture', { item, seconds: time, width: 160, within: true });
/** Let the user choose files with these extensions. Empty when they changed their mind. */
export const pickFiles = (extensions: string[], many = false) =>
  call<string[]>('engine_pick', { extensions, many });
/** Let the user choose a folder. */
export const pickFolder = () => call<string | null>('engine_folder');
const agreed = new Map<string, string | null>();
/**
 * The file that was at a place when the user chose it, and so agreed to replace it. It is given
 * once: consent for one export says nothing about the next.
 */
export function takeConsent(path: string) {
  const mark = agreed.get(path) ?? null;
  agreed.delete(path);
  return mark;
}
/** Let the user choose where a new file goes. */
export const pickSave = async (name: string, extensions: string[]) => {
  const path = (await call<string | null>('engine_save_as', { name, extensions })) ?? undefined;
  if (path) agreed.set(path, await ask<string | null>('mark', { path }).catch(() => null));
  return path;
};

let begun = 0;
const onBegun = new Set<() => void>();
/** Tells everybody who shows jobs that there is a new one. */
export function jobBegan() {
  begun += 1;
  onBegun.forEach((fn) => fn());
}
const subscribeBegun = (fn: () => void) => {
  onBegun.add(fn);
  return () => void onBegun.delete(fn);
};
const readBegun = () => begun;
/** Changes with every new job. */
export const useJobsBegun = () => useSyncExternalStore(subscribeBegun, readBegun, readBegun);
