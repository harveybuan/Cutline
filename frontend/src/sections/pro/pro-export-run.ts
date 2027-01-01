// Runs the export queue, one export after another. It lives outside the export window, so closing
// the window does not lose it.
import type { State, BinItem, Sequence } from './engine-types';
import type { Job } from './pro-export-queue';
import type { Edits, Range, Preset } from './pro-export-settings';

import { useSyncExternalStore } from 'react';

import { params } from './pro-export-settings';
import { errorText } from '../studio/studio-api';
import * as Q from './pro-export-queue';
import { SHUT, frozen, counted, unfrozen } from '../studio/freeze';
import {
  ask,
  run,
  read,
  plain,
  query,
  notify,
  exportTo,
  pickSave,
  pickFolder,
  takeConsent,
} from './engine';

type Input = Record<string, unknown>;
export type Wanted = { name: string; path: string; sequence: number; settings: Input };

let snapshot: { jobs: Job[]; on: boolean } = { jobs: [], on: false };
const listeners = new Set<() => void>();
const put = (change: Partial<typeof snapshot>) => {
  snapshot = { ...snapshot, ...change };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const current = () => snapshot;
export const useQueue = () => useSyncExternalStore(subscribe, current, current);

let keys = 0;
let busy = false;
const solo = new Set<number>();
/** Exports cancelled before the engine gave them a number. */
const unwanted = new Set<number>();
const numbers = new Map<number, number>();
const after = new Map<number, (file: string) => void>();
/** The export window says it is open, so the queue need not report by itself. */
export const watching = { window: false };

/** An export waits or runs, which starting the app again would lose. */
export const unfinished = () =>
  busy || snapshot.jobs.some((j) => j.status === 'waiting' || j.status === 'running');

export function add(list: Wanted[], done?: (file: string) => void) {
  unfrozen();
  const project = read().state?.path ?? '';
  const jobs = list.map(
    (wanted): Job => ({
      ...wanted,
      key: ++keys,
      project,
      agreed: takeConsent(wanted.path),
      status: 'waiting',
      progress: 0,
    })
  );
  if (done && jobs.length === 1) after.set(jobs[0].key, done);
  put({ jobs: [...snapshot.jobs, ...jobs] });
  return jobs.map((job) => job.key);
}
export function start() {
  if (frozen()) return notify(SHUT, true);
  put({ on: true });
  void pump();
}
/** Run these now, whether or not the rest of the queue is running. */
export function startOnly(list: number[]) {
  if (frozen()) return notify(SHUT, true);
  list.forEach((key) => solo.add(key));
  void pump();
}
/** The export under way is finished; nothing new begins. */
export function stop() {
  solo.clear();
  put({ on: false });
}
export function cancel(key: number) {
  const id = numbers.get(key);
  if (id !== undefined) void run('export.queue.cancel', { id });
  else if (busy) unwanted.add(key);
}
export const remove = (key: number) => put({ jobs: Q.remove(snapshot.jobs, key) });
export const move = (key: number, by: -1 | 1) => put({ jobs: Q.move(snapshot.jobs, key, by) });
export function retry(key: number) {
  if (frozen()) return notify(SHUT, true);
  put({ jobs: Q.retry(snapshot.jobs, key) });
  startOnly([key]);
}
export const clearFinished = () => put({ jobs: Q.clearFinished(snapshot.jobs) });
/** Another project is open: what still waits belongs to the one that was left. */
export function leave(project: string) {
  if (snapshot.jobs.some((j) => j.status === 'waiting' && j.project !== project))
    put({ jobs: Q.endWaiting(snapshot.jobs, Q.LEFT, project) });
}

const stopped = (message: string) => read().gone || /engine stopped/i.test(message);

async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (let job; (job = Q.nextJob(snapshot.jobs, snapshot.on, solo)); ) await one(job);
  } finally {
    busy = false;
    if (!snapshot.jobs.some((j) => j.status === 'waiting')) put({ on: false });
  }
}

async function one(job: Job) {
  const set = (change: Partial<Job>) => put({ jobs: Q.patch(snapshot.jobs, job.key, change) });
  const openProject = async () => (await ask<State>('state')).path ?? '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const follow = async (id: number) => {
    // Reading the engine's queue also moves it along.
    const reply = await query<{ items: { id: number; progress: number }[] }>(
      'export.queue.list'
    ).catch(() => undefined);
    if (over) return;
    const found = reply?.items.find((i) => i.id === id);
    if (found) set({ progress: found.progress ?? 0 });
    timer = setTimeout(() => void follow(id), 400);
  };
  try {
    const project = await openProject();
    if (project !== job.project) {
      leave(project);
      return;
    }
    set({ status: 'running' });
    const file = await exportTo(
      job.path,
      { ...job.settings, sequences: [job.sequence], agreed: job.agreed },
      (id) => {
        numbers.set(job.key, id);
        if (unwanted.has(job.key)) void run('export.queue.cancel', { id });
        void follow(id);
      }
    );
    set({ status: 'done', progress: 1, file });
    const done = after.get(job.key);
    // The app keeps a finished file with the project that is open, so that must still be this one.
    const here = (await openProject().catch(() => undefined)) === job.project;
    const more = snapshot.jobs.some((j) => j.status === 'waiting');
    // Telling the window the file is ready closes it, so not while more is to come.
    if (here && done && !more) done(file);
    else {
      if (here) window.dispatchEvent(new CustomEvent('cutline-exported', { detail: file }));
      if (!watching.window) notify(`Exported ${file}`);
    }
  } catch (e) {
    const message = errorText(e);
    if (stopped(message)) {
      set({ status: 'failed', error: Q.GONE });
      put({ jobs: Q.endWaiting(snapshot.jobs, Q.GONE), on: false });
      solo.clear();
      notify(Q.GONE, true);
      return;
    }
    const project = await openProject().catch(() => job.project);
    if (message === 'Cancelled' && project === job.project) set({ status: 'cancelled' });
    else {
      const why =
        project === job.project ? plain(message) : 'You left the project, so this export ended.';
      set({ status: 'failed', error: why });
      if (!watching.window) notify(`${job.name}: ${why}`, true);
    }
  } finally {
    over = true;
    clearTimeout(timer);
    solo.delete(job.key);
    unwanted.delete(job.key);
    numbers.delete(job.key);
    after.delete(job.key);
  }
}

/** The files already in a folder, so an export the user did not name never replaces one. */
export async function namesIn(folder: string) {
  const { entries } = await query<{ entries: { name: string }[] }>('mediaBrowser.list', {
    path: folder,
    fileTypes: 'all',
  });
  return entries.map((entry) => entry.name);
}

/** A path for one more export: the chosen one, unless the queue is already going to write it. */
export const unclaimed = (path: string, extension: string) => counted(() => free(path, extension));
async function free(path: string, extension: string) {
  if (!Q.waitsFor(snapshot.jobs, path)) return path;
  const folder = Q.folderOf(path);
  const waiting = snapshot.jobs
    .filter((j) => Q.folderOf(j.path) === folder)
    .map((j) => Q.fileOf(j.path));
  const stem = Q.fileOf(path).replace(/\.[^.]*$/, '');
  const name = Q.freeName(stem, extension, [...(await namesIn(folder)), ...waiting]);
  return `${folder}/${name}`;
}

/** What the engine makes of these settings for a sequence. It refuses what cannot be written. */
export type Resolved = {
  settings: { path: string };
  range: { seconds: number };
  warnings: string[];
  output: { width: number; height: number };
  summary: { video: string; audio: string; format: string; estimated_size: string };
};
export const resolve = (input: Input, sequence: number) =>
  query<Resolved>('export.resolve', { ...input, sequence });
export const extensionOf = (resolved: Resolved) => resolved.settings.path.split('.').pop()!;

export type Last = { preset: string; edits: Edits; range: Range['mode'] };
const LAST = 'cutline.export-last';
export function lastUsed(): Last | undefined {
  try {
    const last = JSON.parse(localStorage.getItem(LAST) ?? 'null') as Last | null;
    return last && typeof last.preset === 'string' && last.edits ? last : undefined;
  } catch {
    return undefined;
  }
}
export function keepLast(last: Last) {
  try {
    localStorage.setItem(LAST, JSON.stringify(last));
  } catch {
    // Without storage the next quick export uses the default preset.
  }
}

/** The settings used last, or the default preset's when there are none. */
async function lastPreset() {
  const last = lastUsed();
  const get = (name: string) => query<Preset>('export.presets.get', { name });
  let edits = last?.edits ?? {};
  let preset = last && (await get(last.preset).catch(() => undefined));
  if (!preset) {
    const list = await query<{ default: string }>('export.presets.list');
    preset = await get(list.default);
    edits = {};
  }
  return { preset, edits, mode: last?.range ?? ('entire' as const) };
}

/**
 * Ask for one folder, queue an export of each into it replacing nothing, and run the queue. False
 * when no folder was chosen.
 */
export const addToFolder = (list: Omit<Wanted, 'path'>[], extension: string) =>
  counted(() => intoFolder(list, extension));
async function intoFolder(list: Omit<Wanted, 'path'>[], extension: string) {
  const folder = await pickFolder();
  if (!folder) return false;
  add(Q.inFolder(folder, list, extension, await namesIn(folder), snapshot.jobs));
  start();
  return true;
}

/** Preparing an export takes a few questions, and an update waits for the answers. */
const preparing = (work: () => Promise<unknown>) =>
  counted(work).then(
    () => undefined,
    (e) => notify(plain(errorText(e)), true)
  );

/** Every sequence of a bin, with the settings used last. */
export const exportBin = (sequences: BinItem[]) => preparing(() => ofBin(sequences));
async function ofBin(sequences: BinItem[]) {
  if (!sequences.length) return notify('This bin has no sequences to export', true);
  try {
    const { preset, edits, mode } = await lastPreset();
    const range: Range = { mode: mode === 'inOut' ? 'inOut' : 'entire', start: 0, end: 0 };
    const list = await Promise.all(
      sequences.map(async ({ item, name }) => {
        const found = await query<Sequence>('sequence.inspect', { item });
        const settings = params(preset, edits, found.settings, range);
        return { name, sequence: item, settings };
      })
    );
    const extension = extensionOf(await resolve(list[0].settings, list[0].sequence));
    if (await addToFolder(list, extension)) notify(`Added ${list.length} to the export queue`);
  } catch (e) {
    notify(plain(errorText(e)), true);
  }
  return undefined;
}

/** The settings used last, and only the place is asked for. */
export const quickExport = (done?: (file: string) => void) => preparing(() => quickly(done));
async function quickly(done?: (file: string) => void) {
  const { sequence } = read();
  if (!sequence) return notify('Open a sequence first.', true);
  try {
    const { preset, edits, mode } = await lastPreset();
    // Marks chosen in the preview belong to one sequence and are not kept.
    const range: Range = { mode: mode === 'custom' ? 'entire' : mode, start: 0, end: 0 };
    const input = params(preset, edits, sequence.settings, range);
    const extension = extensionOf(await resolve(input, sequence.id));
    const chosen = await pickSave(Q.freeName(sequence.name, extension, []), [extension]);
    if (!chosen) return undefined;
    const path = await unclaimed(chosen, extension);
    startOnly(add([{ name: sequence.name, path, sequence: sequence.id, settings: input }], done));
    notify(`Exporting ${Q.fileOf(path)}`);
  } catch (e) {
    notify(plain(errorText(e)), true);
  }
  return undefined;
}
