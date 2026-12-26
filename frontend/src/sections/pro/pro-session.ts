// Opens the full edit of a project, makes it from the simple one the first time, and keeps it
// saved.
import type { State } from './engine-types';
import type { Project } from '../studio/types';

import { useRef, useState, useEffect } from 'react';

import { call, errorText } from '../studio/studio-api';
import { filesChanged } from './pro-covers';
import { ask, run, seek, plain, pause, query, notify, refresh, useEngine } from './engine';
import { pref, loadPrefs } from './pro-prefs';
import { nameOfFile, versionDue, versionsOf, versionName } from './pro-versions-model';

/**
 * Opening, saving and packing take turns. The engine holds one edit, so a project that is left has
 * to be saved before the next one opens, and a slow start must never bring an old project back.
 */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work);
  turn = mine.catch(() => {});
  return mine;
}
type Place = { Path: string; Exists: boolean };
export const placeOf = (project: string) => call<Place>('engine_edit', { id: project });

/** Start again from the simple edit. The full edit before it stays beside the new one. */
export async function convert(project: Project, paths: Record<string, string>, path: string) {
  const { result } = await ask<{ result: { notes: string[] } }>('adopt', { project, paths });
  await ask('run', { command: 'file.saveAs', input: { path } });
  return result.notes;
}

/** Take over the full edit that came inside a project file. Its media stays in that file. */
export const unpack = (project: string, inside: string) =>
  inTurn(async () => {
    const { Path } = await placeOf(project);
    const before = await ask<State>('state').catch(() => undefined);
    // The project that is still on screen comes first.
    if (before?.dirty && before.path) await ask('run', { command: 'file.save' });
    // This does not touch the edit on screen, so nothing needs putting back when a step fails.
    await ask('unpack', { inside, path: Path });
    await call('engine_unpacked', { project, inside });
    if (before?.path !== Path) return;
    // Unless it is the same project, whose edit has just been replaced.
    await ask('run', { command: 'file.open', input: { path: Path, force: true } });
    await refresh();
  });
/** Put the full edit into the project file. Returns the files that were missing. */
export const pack = (project: string) =>
  inTurn(async () => {
    const { Path } = await placeOf(project);
    const { path, dirty } = await ask<State>('state');
    // From the simple editor the engine may hold nothing, or the project before this one.
    if (path !== Path) {
      await settle();
      await ask('run', { command: 'file.open', input: { path: Path, force: true } });
    } else if (dirty) await ask('run', { command: 'file.save' });
    return (await call<{ missing: string[] }>('engine_pack', { project })).missing;
  });
type Kept = { dir: string; files: string[] };
const listVersions = (file: string) =>
  query<Kept>('file.listAutoSaves', { name: nameOfFile(file) });
export const versions = async (file: string) => versionsOf((await listVersions(file)).files);
/** When the newest version of an edit was made, once it is known. */
const newest = new Map<string, number | undefined>();
/**
 * The engine makes a version only while there is something unsaved, which here is never for long.
 * So one is made on the way to saving, as often as the settings say.
 */
async function keepVersion(file: string) {
  type Prefs = { values: { autoSave?: { enabled?: boolean; intervalMinutes?: number } } };
  const { autoSave } = (await query<Prefs>('prefs.get')).values;
  if (autoSave?.enabled === false) return;
  if (!newest.has(file)) newest.set(file, (await versions(file))[0]?.time);
  const now = Math.floor(Date.now() / 1000);
  if (!versionDue(newest.get(file), autoSave?.intervalMinutes ?? 5, now)) return;
  await ask('run', { command: 'file.autoSaveNow' });
  newest.set(file, now);
}
/** Save what is open, if it is still this file. */
const keep = (file: string) =>
  inTurn(async () => {
    const now = await ask<State>('state');
    if (!now.dirty || now.path !== file) return;
    // Without a version the work itself must still be saved.
    await keepVersion(file).catch(() => {});
    await ask('run', { command: 'file.save' });
  });
/** Go back to an older version. What was there until now becomes a version itself. */
export const restoreVersion = (file: string, version: string) =>
  inTurn(async () => {
    const now = await ask<State>('state');
    if (now.path !== file) throw new Error('Another project is open now.');
    try {
      await ask('restore', { version, name: versionName(nameOfFile(file), new Date()) });
    } finally {
      await refresh();
    }
  });

/**
 * The engine holds one edit, and opening another one puts it away. So what is unsaved is saved
 * first, and when that fails nothing else is opened.
 */
async function settle() {
  const now = await ask<State>('state').catch(() => undefined);
  if (!now?.dirty || !now.path) return;
  try {
    await ask('run', { command: 'file.save' });
  } catch (e) {
    throw new Error(
      `The project before this one has changes that could not be saved, so it stays open. ${plain(errorText(e))}`
    );
  }
}

export type Lost = { id: string; savedAt: string; savedUnix: number; projectPath: string | null };
/** Work the engine was still holding when the app ended unexpectedly, for this edit alone. */
export async function lostWork(file: string) {
  const list = await query<Lost[]>('file.recoveryList').catch(() => []);
  return list.filter((l) => l.projectPath === file).sort((a, b) => b.savedUnix - a.savedUnix)[0];
}
/** Bring it back. The edit as it was saved stays among the older versions. */
export const recoverWork = (file: string, lost: Lost) =>
  inTurn(async () => {
    const now = await ask<State>('state');
    if (now.path !== file) throw new Error('Another project is open now.');
    try {
      await ask('recover', { id: lost.id, name: versionName(nameOfFile(file), new Date()) });
    } finally {
      await refresh();
    }
  });

export type Phase = 'opening' | 'open' | 'failed';
export function useSession(project: Project, paths: Record<string, string>) {
  const { state, gone } = useEngine();
  const [phase, setPhase] = useState<Phase>('opening');
  const [saved, setSaved] = useState('Saved on Mac');
  const [again, retry] = useState(0);
  const from = useRef({ project, paths });
  from.current = { project, paths };

  useEffect(() => {
    let open = true;
    let file = '';
    setPhase('opening');
    inTurn(async () => {
      const { project: simple, paths: files } = from.current;
      // The user may have gone on to another project while this one waited.
      if (!open) return;
      const place = await placeOf(simple.Id);
      if (!open) return;
      const held = await ask<State>('state').catch(() => undefined);
      const same = held?.dirty && held.path === place.Path;
      if (!same) await settle();
      // What the engine still holds of this edit is newer than its file.
      if (same) await ask('run', { command: 'file.save' }).catch(() => {});
      else if (place.Exists)
        await ask('run', { command: 'file.open', input: { path: place.Path, force: true } });
      else (await convert(simple, files, place.Path)).forEach((note) => notify(note, true));
      file = place.Path;
      await refresh();
      if (!open) return;
      setPhase('open');
      void loadPrefs();
      await seek(0);
    }).catch((e) => {
      if (!open) return;
      notify(errorText(e), true);
      setPhase('failed');
    });
    return () => {
      open = false;
      void pause();
      // Leaving must not lose the last second of work. The file is known once it was opened.
      if (file)
        void keep(file).catch((e) =>
          notify(
            `The last changes could not be saved. Open this project again to try once more. ${plain(errorText(e))}`,
            true
          )
        );
    };
  }, [project.Id, again]);

  // Every change is saved shortly after it. The engine also keeps a journal for crashes.
  const revision = state?.revision;
  const file = state?.path ?? '';
  const dirty = phase === 'open' && !!state?.dirty && !!file;
  useEffect(() => {
    if (!dirty) return undefined;
    setSaved('Saving…');
    const timer = setTimeout(
      () =>
        keep(file)
          .then(() => {
            setSaved('Saved on Mac');
            return refresh();
          })
          .catch((e) => {
            setSaved('Save failed');
            notify(errorText(e), true);
          }),
      900
    );
    return () => clearTimeout(timer);
  }, [dirty, revision, file]);

  // Files that are still being recorded, or were made anew by another program, are read again.
  useEffect(() => {
    if (phase !== 'open') return undefined;
    let last = 0;
    const look = async () => {
      if (!pref('media.refreshGrowingFiles', true) || document.hidden) return;
      last = Date.now();
      await ask('files.look');
      await new Promise((next) => setTimeout(next, 700));
      const changed = await ask<number>('files.changed');
      if (!changed) return;
      filesChanged();
      await refresh();
      notify(changed === 1 ? 'A file changed and was read again' : `${changed} files changed`);
    };
    const now = () => void look().catch(() => {});
    const timer = setInterval(() => {
      if (Date.now() - last >= pref('media.growingRefreshSeconds', 60) * 1000) now();
    }, 1000);
    window.addEventListener('focus', now);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', now);
    };
  }, [phase, project.Id]);

  return { phase, saved, gone, retry: () => retry((n) => n + 1) };
}
export const undo = () => run('edit.undo');
export const redo = () => run('edit.redo');
