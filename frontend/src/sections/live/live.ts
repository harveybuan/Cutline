// The live recording as the page knows it. The recording itself runs in the host.
import type { Line, Saved, Moment, Recording } from './live-moments';

import type { Sense, Message } from './live-sense';

import { useSyncExternalStore } from 'react';

import { senseOf, joined, spokenMoments } from './live-sense';
import { due, peakOf, covered, quoteOf, remember, clipName } from './live-moments';
import { call, desktop, errorText } from '../studio/studio-api';
import { SHUT, frozen, unfrozen } from '../studio/freeze';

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
  /** Captions, zoom and even loudness on saved clips. */
  lively: boolean;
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
  /** What kind of moment each one is, by its time. A studied moment that tells nothing is here
   * too, without a value. */
  senses: Record<number, Sense | undefined>;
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
    lively: found.lively !== false,
  };
}
let state: State = {
  ...readWishes(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)),
  site: 'youtube',
  recording: null,
  moments: [],
  graph: { From: 0, Levels: [] },
  quotes: {},
  senses: {},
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
  const { minutes, record, save, agreed, speech, lively } = state;
  try {
    localStorage.setItem(KEY, JSON.stringify({ minutes, record, save, agreed, speech, lively }));
  } catch {
    // Without storage the choice still holds until the app closes.
  }
}

export type Speech = { Language: string; Lines: Line[] };
const spoken = remember((start, end, model) => call<Speech>('live_words', { start, end, model }));
export const words = (start: number, end: number) => spoken.read(start, end, state.speech);
/** Counts recordings, so that nothing of an earlier one is kept. */
let recordings = 0;
export const generation = () => recordings;
/** The moments the host found, what was written down of the whole recording, and the minute of it
 * that is written down next. */
let detected: Moment[] = [];
let heard: Line[] = [];
let minute = 0;
/** How often the minute in turn could not be written down. */
let missed = 0;
/** Writing down falls behind a stream at some point. Then older minutes are left out. */
const BACKLOG = 600;
/** The detected moments, and those that only the words give away, in the order they happened. */
export function allMoments(found: Moment[]): Moment[] {
  const span = state.recording ?? undefined;
  return [...found, ...spokenMoments(heard, found, span)].sort((a, b) => a.Time - b.Time);
}
const publish = () => set({ moments: allMoments(detected) });

/** What was said and written around a moment, and what kind of moment that makes it. */
async function studyMoment(m: Moment, of: number) {
  const { From, To, Chat } = state.recording!;
  let lines: Line[] = [];
  let quoted: string | undefined;
  if (state.speech) {
    // Agents want to know what led to a moment, so a little more is written down.
    lines = await words(Math.max(From, m.Start - 10), Math.min(To, m.End + 5))
      .then((said) => said.Lines)
      // Without words the card still says what was heard.
      .catch(() => []);
    quoted = quoteOf(lines, m.Time);
  }
  const chat = Chat
    ? await call<{ Messages: Message[] }>('live_chat', { start: m.Start, end: m.End })
        .then((said) => said.Messages)
        .catch(() => [])
    : [];
  if (of !== recordings) return;
  set({
    senses: { ...state.senses, [m.Time]: senseOf(m, lines, chat) },
    ...(quoted !== undefined && { quotes: { ...state.quotes, [m.Time]: quoted } }),
  });
}
/** The next minute to write down. */
const nextMinute = (r: Recording) =>
  Math.max(minute, Math.floor(Math.max(r.From, r.To - BACKLOG) / 60));
/** Words of an ended recording are still being written down, which can bring more moments. */
export function stillStudying(r: Recording) {
  if (!state.speech || nextMinute(r) * 60 >= r.To) return false;
  // Nothing else may be asking for it any more.
  void study();
  return true;
}
/** Write down the next finished minute, for moments that only the words give away. Says whether
 * there was one. */
async function writeMinute(of: number) {
  const r = state.recording;
  if (!state.speech || !r) return false;
  const next = nextMinute(r);
  const ended = r.Ended !== null;
  // A minute that has not ended yet waits, unless the recording has.
  if (next * 60 >= r.To || (!ended && (next + 1) * 60 > r.To)) return false;
  // A few seconds more keep the words at the edge whole.
  const from = Math.max(r.From, next * 60 - 3);
  const to = Math.min(r.To, (next + 1) * 60);
  const said = to - from < 1 ? null : await words(from, to).catch(() => undefined);
  if (of !== recordings) return false;
  // Two more tries, each in a later round, then go on without it.
  if (said === undefined && (missed += 1) < 3) {
    // An ended recording has no more rounds of its own, so one is made.
    if (state.recording?.Ended !== null) setTimeout(() => void study(), 1500);
    return false;
  }
  missed = 0;
  minute = next + 1;
  if (said) {
    const kept = heard.filter((l) => l.End > (state.recording?.From ?? 0));
    heard = joined(kept, said.Lines, next * 60 - 1.5, to);
    publish();
  }
  return true;
}
/** One thing after the other: moments first, the newest first, then the finished minutes. A stream
 * finds them faster than that only for a while. */
let studying = false;
async function study() {
  if (studying) return;
  studying = true;
  const of = recordings;
  try {
    while (of === recordings && state.recording) {
      const next = [...state.moments]
        .reverse()
        .find(
          (m) =>
            (!(m.Time in state.senses) || (state.speech && !(m.Time in state.quotes))) &&
            m.Start >= state.recording!.From
        );
      if (next) await studyMoment(next, of);
      else if (!(await writeMinute(of))) return;
    }
  } finally {
    studying = false;
  }
}

export const running = (r: Recording | null) => !!r && r.Ended === null;
let timer: ReturnType<typeof setTimeout> | undefined;
let round = 0;
/** Moments the app has tried to save by itself. One that failed is not tried for ever. */
let tried = new Set<number>();
/** Clips are saved one after the other, without holding up what is shown. */
let saves: Promise<unknown> = Promise.resolve();
async function follow() {
  timer = undefined;
  try {
    const recording = await call<Recording | null>('live_state');
    const over = !running(recording);
    // Finding moments reads the whole recording, so that happens less often.
    round += 1;
    if (over || round % 3 === 1) detected = await call<Moment[]>('live_moments');
    const graph = recording?.To
      ? await call<Graph>('live_graph', { seconds: SHOWN }).catch(() => state.graph)
      : { From: 0, Levels: [] };
    set({ recording, graph });
    publish();
    void study();
    if (over) return;
    if (state.save && recording)
      for (const m of due(state.moments, recording.Clips, tried)) {
        tried.add(m.Time);
        const name = clipName(m, state.senses[m.Time]?.Kind);
        const of = recording.Run;
        saves = saves
          .then(() => {
            // One that waited until another recording began is dropped.
            if (state.recording?.Run === of) return saveClip(m.Start, m.End, name);
            return undefined;
          })
          .catch(() => {});
      }
  } catch {
    // The next round asks again.
  }
  timer ??= setTimeout(follow, 1500);
}
export async function start() {
  if (running(state.recording)) return;
  if (frozen()) return set({ error: SHUT });
  try {
    const recording = await call<Recording>('live_start', { minutes: state.minutes });
    tried = new Set();
    round = 0;
    spoken.forget();
    recordings += 1;
    detected = [];
    heard = [];
    minute = 0;
    missed = 0;
    set({
      recording,
      moments: [],
      quotes: {},
      senses: {},
      graph: { From: 0, Levels: [] },
      error: '',
    });
    clearTimeout(timer);
    timer = setTimeout(follow, 500);
  } catch (e) {
    set({ error: errorText(e) });
  }
}
export const stop = () => call('live_stop').catch(() => {});

/** How long a clip waits for its words. */
const WAIT = 20_000;
/** What goes on top of a livelier clip: what is said in it, when speech to text is on, and the
 * second it is about. */
async function dressing(from: number, to: number) {
  const end = Math.min(to, state.recording?.To ?? to);
  let lines: Line[] = [];
  // A long clip is saved plain, so nothing is written down for it.
  if (state.speech && end - from >= 0.5 && end - from <= 120)
    lines = await Promise.race([
      words(from, end).then((said) => said.Lines),
      new Promise<Line[]>((done) => setTimeout(done, WAIT, [])),
    ]).catch(() => []);
  return {
    captions: lines.map((l) => ({ start: l.Start, end: l.End, text: l.Text })),
    peak: peakOf(state.moments, from, end),
  };
}
/** `of` is the recording the times are from, asked before anything is waited for. */
export async function saveClip(
  from: number,
  to: number,
  name: string,
  lively = state.lively,
  of = state.recording?.Run
): Promise<Saved> {
  if (of === undefined) throw Error('Nothing was recorded yet.');
  unfrozen();
  set({ saving: state.saving + 1 });
  try {
    const saved = await call<Saved>('live_clip', {
      start: from,
      end: to,
      name,
      recording: of,
      ...(lively && { lively: await dressing(from, to) }),
    });
    const { recording } = state;
    if (recording?.Run === of && !recording.Clips.some((c) => c.Path === saved.Path))
      set({ recording: { ...recording, Clips: [...recording.Clips, saved] } });
    return saved;
  } finally {
    set({ saving: state.saving - 1 });
  }
}
/** For the user, who sees what went wrong. An agent gets the reason as an answer. */
export const keepClip = (from: number, to: number, name: string, of?: number) =>
  saveClip(from, to, name, state.lively, of).catch((e) => set({ error: errorText(e) }));
/** Save a clip of every moment in the recording that is not in one yet, from its beginning. */
export async function saveAll() {
  const { recording } = state;
  if (!recording) return;
  for (const m of state.moments) {
    if (state.recording?.Run !== recording.Run) return;
    if (m.Start >= recording.From && !covered(m, state.recording.Clips))
      await keepClip(m.Start, m.End, clipName(m, state.senses[m.Time]?.Kind), recording.Run);
  }
}
export async function saveWhole() {
  if (frozen()) return set({ error: SHUT });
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
