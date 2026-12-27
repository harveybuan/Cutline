// The live recording as the page knows it. The recording itself runs in the host.
import type { Line, Saved, Moment, Recording } from './live-moments';

import { useSyncExternalStore } from 'react';

import { due, covered, quoteOf, remember, clipName } from './live-moments';
import { call, desktop, errorText } from '../studio/studio-api';

export type Site = 'youtube' | 'twitch';
type Wishes = {
  /** How many minutes of a stream are kept. */
  minutes: number;
  /** Record a stream as soon as it is open. */
  record: boolean;
  /** Save strong moments without asking. */
  save: boolean;
  /** The user has read what may be recorded. */
  agreed: boolean;
  /** The model that writes down what is said. Empty when that is off. */
  speech: string;
};
export type Graph = { From: number; Levels: number[] };
/** Seconds in the graph. */
export const SHOWN = 180;
type State = Wishes & {
  site: Site;
  recording: Recording | null;
  moments: Moment[];
  /** Loudness of the last seconds, in decibels. */
  graph: Graph;
  /** What was said at a moment, by its time. */
  quotes: Record<number, string>;
  /** Clips being cut at the moment. */
  saving: number;
  error: string;
};
const KEY = 'cutline.live';
/** A whole stream is one of up to a day. */
export const WHOLE = 1440;
export const LENGTHS = [WHOLE, 480, 120, 30];

/** Anything odd in storage falls back. */
export function readWishes(raw: string | null): Wishes {
  let found: Partial<Record<keyof Wishes, unknown>> = {};
  try {
    found = JSON.parse(raw ?? '{}') ?? {};
  } catch {
    // Damaged storage: start over.
  }
  const agreed = found.agreed === true;
  return {
    minutes: LENGTHS.find((n) => n === found.minutes) ?? WHOLE,
    record: agreed && found.record === true,
    save: found.save === true,
    agreed,
    speech: typeof found.speech === 'string' ? found.speech : '',
  };
}
let state: State = {
  ...readWishes(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)),
  site: 'youtube',
  recording: null,
  moments: [],
  graph: { From: 0, Levels: [] },
  quotes: {},
  saving: 0,
  error: '',
};
const listeners = new Set<() => void>();
const set = (change: Partial<State>) => {
  state = { ...state, ...change };
  listeners.forEach((fn) => fn());
};
export const read = () => state;
export const useLive = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    read,
    read
  );
export const chooseSite = (site: Site) => state.site !== site && set({ site });
export const dismissError = () => set({ error: '' });
export function wish(change: Partial<Wishes>) {
  set(change);
  const { minutes, record, save, agreed, speech } = state;
  try {
    localStorage.setItem(KEY, JSON.stringify({ minutes, record, save, agreed, speech }));
  } catch {
    // Without storage the choice still holds until the app closes.
  }
}

export type Speech = { Language: string; Lines: Line[] };
const spoken = remember((start, end, model) => call<Speech>('live_words', { start, end, model }));
export const words = (start: number, end: number) => spoken.read(start, end, state.speech);
/** Write down one moment after the other, the newest first. A stream finds them faster than that
 * only for a while. */
let writing = false;
async function quote() {
  if (writing || !state.speech) return;
  writing = true;
  try {
    for (;;) {
      const next = [...state.moments]
        .reverse()
        .find((m) => !(m.Time in state.quotes) && m.Start >= (state.recording?.From ?? Infinity));
      if (!next || !state.speech) return;
      // Agents want to know what led to a moment, so a little more is written down.
      const { From, To } = state.recording ?? { From: next.Start, To: next.End };
      const text = await words(Math.max(From, next.Start - 10), Math.min(To, next.End + 5))
        .then((said) => quoteOf(said.Lines, next.Time))
        // Without words the card still says what was heard.
        .catch(() => '');
      set({ quotes: { ...state.quotes, [next.Time]: text } });
    }
  } finally {
    writing = false;
  }
}

export const running = (r: Recording | null) => !!r && r.Ended === null;
let timer: ReturnType<typeof setTimeout> | undefined;
let round = 0;
/** Moments the app has tried to save by itself. One that failed is not tried for ever. */
let tried = new Set<number>();
async function follow() {
  timer = undefined;
  try {
    const recording = await call<Recording | null>('live_state');
    const over = !running(recording);
    // Finding moments reads the whole recording, so that happens less often.
    round += 1;
    const moments = over || round % 3 === 1 ? await call<Moment[]>('live_moments') : state.moments;
    const graph = recording?.To
      ? await call<Graph>('live_graph', { seconds: SHOWN }).catch(() => state.graph)
      : { From: 0, Levels: [] };
    set({ recording, moments, graph });
    void quote();
    if (over) return;
    if (state.save && recording)
      for (const m of due(moments, recording.Clips, tried)) {
        tried.add(m.Time);
        await saveClip(m.Start, m.End, clipName(m)).catch(() => {});
      }
  } catch {
    // The next round asks again.
  }
  timer ??= setTimeout(follow, 1500);
}
export async function start() {
  if (running(state.recording)) return;
  try {
    const recording = await call<Recording>('live_start', { minutes: state.minutes });
    tried = new Set();
    round = 0;
    spoken.forget();
    set({ recording, moments: [], quotes: {}, graph: { From: 0, Levels: [] }, error: '' });
    clearTimeout(timer);
    timer = setTimeout(follow, 500);
  } catch (e) {
    set({ error: errorText(e) });
  }
}
export const stop = () => call('live_stop').catch(() => {});

export async function saveClip(from: number, to: number, name: string): Promise<Saved> {
  set({ saving: state.saving + 1 });
  try {
    const saved = await call<Saved>('live_clip', { start: from, end: to, name });
    const { recording } = state;
    if (recording && !recording.Clips.some((c) => c.Path === saved.Path))
      set({ recording: { ...recording, Clips: [...recording.Clips, saved] } });
    return saved;
  } finally {
    set({ saving: state.saving - 1 });
  }
}
/** For the user, who sees what went wrong. An agent gets the reason as an answer. */
export const keepClip = (from: number, to: number, name: string) =>
  saveClip(from, to, name).catch((e) => set({ error: errorText(e) }));
/** Save a clip of every moment in the recording that is not in one yet, from its beginning. */
export async function saveAll() {
  const { recording } = state;
  if (!recording) return;
  for (const m of state.moments)
    if (m.Start >= recording.From && !covered(m, state.recording?.Clips ?? []))
      await keepClip(m.Start, m.End, clipName(m));
}
export async function saveWhole() {
  set({ saving: state.saving + 1 });
  try {
    await call('live_whole');
    set({ recording: await call<Recording | null>('live_state') });
  } catch (e) {
    set({ error: errorText(e) });
  } finally {
    set({ saving: state.saving - 1 });
  }
}
// After the page was loaded again, a recording may still be running.
if (desktop()) void follow();
