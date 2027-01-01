'use client';

import type { Asset, Project } from '../types';
import type { Mode } from '../../editor/editor-preview';
import type { Playback } from '../../discovery/view/youtube-browser';
import type { Opened, Status, Publish, Receipt, Summary, Imported, Originals } from '../studio-api';
import { viewOf, converts } from '../visible';
import { hideProject, hiddenProjects } from '../hidden-projects';
import { SHUT, frozen, keeping, unfrozen, unsavedWork } from '../freeze';
import {
  read as readUpdate,
  watch as watchUpdates,
  check as checkUpdate,
  choose as chooseUpdate,
  noticed,
  install as installUpdate,
  useUpdate,
} from '../update';

import { listen } from '@tauri-apps/api/event';
import { useRef, useState, useEffect, useCallback, useSyncExternalStore } from 'react';

import {
  Box,
  Alert,
  Stack,
  Button,
  Divider,
  Tooltip,
  Snackbar,
  InputBase,
  TextField,
  Typography,
  LinearProgress,
} from '@mui/material';

import { appearance, useAppearance, restoreAppearance } from 'src/ui/appearance';
import { Icon } from 'src/ui/icon';

import { Settings } from './settings';
import { Editor } from '../../editor/view/editor';
import { EditorClock } from '../../editor/editor-clock';
import { separate } from '../../editor/editor-links';
import { withClips } from '../../editor/editor-timeline';
import { ProEditor } from '../../pro/pro-editor';
import { filesOver, filesDropped } from '../../pro/pro-files-drop';
import { ExportPanel } from '../../pro/pro-export';
import { LiveButton } from '../../live/live-bar';
import { UpdateWindow } from '../../pro/pro-help';
import { read as readLive, running } from '../../live/live';
import { unfinished } from '../../pro/pro-export-run';
import { AgentPanel } from '../../agent/view/agent-panel';
import { crowded, widthIn, keepWidth, storedWidth } from '../../agent/terminal-width';
import { Sheet, Action, LinkField } from '../studio-controls';
import { ExportDialog } from '../../publishing/view/export-dialog';
import {
  ask,
  play,
  seek,
  pause,
  exportTo,
  useEngine,
  read as readEngine,
  run as importIntoFull,
} from '../../pro/engine';
import { browse, useAgentTools } from '../../agent/use-agent-tools';
import { pack, redo, undo, unpack, placeOf } from '../../pro/pro-session';
import {
  call,
  media,
  shows,
  upload,
  desktop,
  projects,
  errorText,
  importFile,
  onPage,
} from '../studio-api';
import {
  blank,
  timecode,
  editsText,
  addYouTube,
  appendAsset,
  linkOriginal,
  needOriginals,
} from '../project';

type Modal =
  | 'projects'
  | 'link'
  | 'export'
  | 'settings'
  | 'update'
  | 'align'
  | 'version'
  | 'found'
  | '';
type History = { current: Project; past: Project[]; future: Project[] };
const watchRoom = (fn: () => void) => {
  window.addEventListener('resize', fn);
  return () => window.removeEventListener('resize', fn);
};
/** The width of the page, which changes with the window and with the size of the interface. */
const useRoom = () =>
  useSyncExternalStore(
    watchRoom,
    () => document.documentElement.clientWidth,
    () => 1440
  );
const fresh = (current: Project): History => ({ current, past: [], future: [] });
/** One way of showing one file. Another file behind the same clip is looked at anew. */
/** Shown while it runs, and the one job that gives way to a project opened from the Finder. */
const CHECKING = 'Checking originals';
const viewKey = (asset: Asset, path = '') => [asset.Id, path, asset.Profile ?? ''].join('\n');

export function Studio() {
  // Drawn anew when the language or the look changes.
  useAppearance();
  const [history, setHistory] = useState(() => fresh(blank()));
  const p = history.current;
  const latest = useRef(p);
  latest.current = p;
  const [paths, setPaths] = useState<Record<string, string>>({});
  /** What the page shows for an original, and why there is nothing to show. By `viewKey`. */
  const [views, setViews] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [making, setMaking] = useState('');
  /** The originals of the project that was just opened are still being read. */
  const [checking, setChecking] = useState(false);
  const checkingNow = useRef(checking);
  checkingNow.current = checking;
  const [modal, show] = useState<Modal>('');
  const [clock] = useState(() => new EditorClock());
  const [agentOpen, showAgent] = useState(false);
  const [watch, askWatch] = useState<{ agent: string }>();
  const [chosenWidth, chooseWidth] = useState(storedWidth);
  const room = useRoom();
  const agentWidth = widthIn(chosenWidth, room);
  const compact = crowded(agentOpen, agentWidth, room);
  const [dropping, hover] = useState(false);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState('Local project');
  const [error, fail] = useState('');
  const [message, note] = useState('');
  const [busy, setBusy] = useState('');
  const busyNow = useRef('');
  const nowBusy = (label: string) => {
    busyNow.current = label;
    setBusy(label);
  };
  const [progress, update] = useState<Status | null>(null);
  const [summary, list] = useState<Summary[]>([]);
  /** Projects taken off the list, and whether they are shown for now. */
  const [hidden, setHidden] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [mode, setMode] = useState<Mode>('edit');
  const [pending, stage] = useState<Imported>();
  const [shift, setShift] = useState('0');
  const [after, resume] = useState<Modal>('');
  const [receipt, review] = useState<Receipt>();
  const [settingsFrom, back] = useState<Modal>('');
  /** Files that match a YouTube video by title only, by asset. */
  const [found, setFound] = useState<Record<string, string>>({});
  const [comparing, compare] = useState('');
  const [version, setVersion] = useState<Opened>();
  /** The full editor is open instead of the simple one. */
  const [full, setFull] = useState(false);
  const engine = useEngine();
  const isFull = useRef(full);
  isFull.current = full;
  const writes = useRef(Promise.resolve());
  const ticket = useRef(0);
  // Read by the updater, which cannot wait for the next drawing.
  const savedNow = useRef(saved);
  savedNow.current = saved;
  const save = useCallback((project: Project) => {
    if (!desktop()) return;
    const id = ++ticket.current;
    savedNow.current = 'Saving…';
    setSaved('Saving…');
    writes.current = writes.current
      .then(() => keeping(project.Id, () => projects('save', project.Id, project)))
      .then(() => {
        if (ticket.current === id) setSaved((savedNow.current = 'Saved on Mac'));
      })
      .catch((e) => {
        if (ticket.current === id) {
          setSaved((savedNow.current = 'Save failed'));
          fail(errorText(e));
        }
      });
  }, []);
  const edit = useCallback(
    (changed: Project) => {
      if (frozen()) return fail(SHUT);
      const next = separate(changed);
      // An agent's next call can arrive before this one is drawn.
      latest.current = next;
      setHistory((old) => ({
        current: next,
        past: [...old.past.slice(-79), old.current],
        future: [],
      }));
      save(next);
    },
    [save]
  );
  const restore = useCallback(
    (forward: boolean) => {
      const src = forward ? history.future : history.past;
      const next = frozen() ? undefined : src.at(-1);
      if (!next) return false;
      setHistory({
        current: next,
        past: forward ? [...history.past, p] : src.slice(0, -1),
        future: forward ? src.slice(0, -1) : [...history.future, p],
      });
      save(next);
      return true;
    },
    [history, p, save]
  );
  const openProject = async (id: string) => {
    await writes.current;
    const project = separate(await projects<Project>('open', id));
    latest.current = project;
    setPaths({});
    setViews({});
    setProblems({});
    showing.current.clear();
    setHistory(fresh(project));
    setSaved('Saved on Mac');
    show('');
    review(undefined);
    // An empty project starts at YouTube. Otherwise nothing loads from it until it is needed.
    setMode(project.Clips.length ? 'edit' : 'youtube');
    // A project that was taken to the full editor stays there.
    const place = await placeOf(id).catch(() => undefined);
    setFull(!!place?.Exists);
    return !!place?.Exists;
  };
  /** Read the originals of the open project, which takes long when they are large. The project can
   * be looked at meanwhile. */
  const checkOriginals = async (inFull = false) => {
    const project = latest.current;
    if (!project.Assets.some((a) => !a.YouTube || a.Linked)) return;
    setChecking(true);
    try {
      const found = await call<Originals>('check_originals', { id: project.Id });
      if (latest.current.Id !== project.Id) return;
      setPaths((old) => ({ ...old, ...found.Paths }));
      const copies = project.Assets.filter((a) => found.Previews[a.Id]);
      setViews(
        Object.fromEntries(copies.map((a) => [viewKey(a, found.Paths[a.Id]), found.Previews[a.Id]]))
      );
      if (!inFull && project.Assets.some((a) => !a.YouTube && !found.Paths[a.Id]))
        fail('Some originals are offline. Reconnect them in the media bin.');
    } catch (e) {
      if (errorText(e) !== 'Cancelled') throw e;
      note('The originals were not checked. Open the project again to use them.');
    } finally {
      setChecking(false);
    }
  };
  const checkLater = useRef(async (_: boolean) => {});
  checkLater.current = (inFull) => run(CHECKING, () => checkOriginals(inFull));
  const openChecked = async (id: string) => checkOriginals(await openProject(id));
  useEffect(() => {
    let active = true;
    if (!desktop()) {
      setReady(true);
      return undefined;
    }
    restoreAppearance()
      .then(() => projects<Summary[]>('list'))
      .then(async (entries) => {
        if (!active) return;
        const { start } = appearance();
        if (start === 'new' || !entries.length) setMode('youtube');
        else {
          const inFull = await openProject(entries[0].Id);
          if (active) void checkLater.current(inFull);
        }
        if (!active || start !== 'list' || !entries.length) return;
        list(entries);
        setHidden(hiddenProjects());
        show('projects');
      })
      .catch((e) => fail(errorText(e)))
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    // The macOS Edit menu claims these shortcuts before the page sees a key press.
    if (desktop()) {
      const unsub = listen<string>('edit-command', ({ payload }) => {
        // Typing in the YouTube page must not undo the edit beside it.
        if (!document.hasFocus()) return;
        if (editsText(document.activeElement)) document.execCommand(payload);
        else if (modal) return;
        else if (isFull.current) void (payload === 'redo' ? redo() : undo());
        else restore(payload === 'redo');
      });
      return () => {
        unsub.then((f) => f()).catch(() => {});
      };
    }
    const key = (e: KeyboardEvent) => {
      if (
        modal ||
        !(e.metaKey || e.ctrlKey) ||
        e.key.toLowerCase() !== 'z' ||
        editsText(document.activeElement)
      )
        return;
      e.preventDefault();
      if (isFull.current) void (e.shiftKey ? redo() : undo());
      else restore(e.shiftKey);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [restore, modal]);
  useEffect(() => {
    if (!busy) return undefined;
    const t = setInterval(
      () =>
        call<Status | null>('progress')
          .then(update)
          .catch(() => {}),
      300
    );
    return () => clearInterval(t);
  }, [busy]);
  const run = async (label: string, fn: () => Promise<void>) => {
    if (frozen()) return fail(SHUT);
    // What was drawn last can be older than a job that began meanwhile.
    if (busyNow.current) {
      fail('Finish or cancel your current job first.');
      return;
    }
    nowBusy(label);
    fail('');
    try {
      await fn();
    } catch (e) {
      if (errorText(e) !== 'Cancelled') fail(errorText(e));
    } finally {
      nowBusy('');
      update(null);
    }
  };
  const openSettings = () => {
    back(modal);
    show('settings');
  };
  const showing = useRef(new Set<string>());
  /** Make sure that there is a picture of a file, before it counts as imported or once it is open. */
  const prepare = async (asset: Asset, path: string) => {
    const key = viewKey(asset, path);
    showing.current.add(key);
    if (!asset.Width || asset.Still) return;
    setMaking(key);
    try {
      const view = await viewOf(converts(asset) ? undefined : path, views[key], shows, (again) =>
        call<string>('make_preview', { asset, again })
      );
      setViews((old) => ({ ...old, [key]: view }));
      setProblems(({ [key]: _, ...rest }) => rest);
    } catch (e) {
      const cancelled = errorText(e) === 'Cancelled';
      setProblems((old) => ({ ...old, [key]: cancelled ? 'No preview was made.' : errorText(e) }));
      throw e;
    } finally {
      setMaking('');
    }
  };
  const prepareAgain = useRef(async (_: Asset, _path: string) => {});
  prepareAgain.current = (asset, path) => run('Making a preview', () => prepare(asset, path));
  const receive = (file: Imported) => {
    const next = appendAsset(latest.current, file.Asset);
    setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path }));
    edit(next);
    setMode('edit');
    show('');
  };
  /** Keep the edit and everything in it as one file. */
  const saveFile = (ask = false) =>
    run('Saving project', async () => {
      await writes.current;
      const project = latest.current;
      const { Path, Missing } = await call<{ Path: string; Missing: string[] }>('save_file', {
        project,
        ask,
      });
      const place = await placeOf(project.Id);
      if (place.Exists) Missing.push(...(await pack(project.Id)));
      note('Saved ' + Path.split('/').pop());
      if (Missing.length)
        throw Error(
          'Saved, but these originals were missing or changed: ' +
            Missing.join(', ') +
            '. Reconnect them and save again.'
        );
    });
  const openFile = (path?: string, choice = '') =>
    run('Opening project', async () => {
      await writes.current;
      const found = await call<Opened>('open_file', { path: path ?? null, choice });
      if (found.Id) {
        if (found.Edit) await unpack(found.Id, found.Edit);
        await openChecked(found.Id);
      } else {
        setVersion(found);
        show('version');
      }
    });
  const [asked, setAsked] = useState('');
  const openAsked = useRef(async (_: string) => {});
  openAsked.current = openFile;
  const openedFile = async () => setAsked((await call<string | null>('opened_file')) ?? '');
  useEffect(() => {
    if (!asked || !ready) return;
    // The app may still read the originals of the project from last time, which is not needed now.
    if (busy === CHECKING) call('cancel').catch(() => {});
    if (busy) return;
    setAsked('');
    void openAsked.current(asked);
    // It is opened once whatever runs is done.
  }, [asked, ready, busy]);
  const link = (file: Imported, by: number, message = 'File linked') => {
    if (frozen()) return fail(SHUT);
    // Undo should step through edits, never back to a clip without its file.
    const swap = (item: Project) => linkOriginal(item, file.Asset, by);
    setHistory((old) => ({
      current: swap(old.current),
      past: old.past.map(swap),
      future: old.future.map(swap),
    }));
    setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path }));
    save(swap(latest.current));
    stage(undefined);
    note(message);
  };
  const takeFile = (asset: Asset, path: string) =>
    run('Preparing ' + asset.Name, async () => {
      const file = await importFile(undefined, asset, path);
      link(file, 0, 'Using ' + path.split('/').pop() + ' for this video');
    });
  // Look for the user's own file of every YouTube video in the edit, so that its graph appears and
  // exporting needs no questions. Each video is looked up once, and again when Export opens.
  const looked = useRef(new Set<string>());
  const wanted = p.Assets.find(
    (a) => a.YouTube && !paths[a.Id] && !a.Linked && !looked.current.has(p.Id + a.Id)
  );
  const lookUp = useRef(async () => {});
  lookUp.current = async () => {
    const asset = wanted;
    if (!asset) return;
    looked.current.add(p.Id + asset.Id);
    const project = p.Id;
    const match = await call<{ Path: string; Certain: boolean } | null>('find_original', {
      id: asset.YouTube,
      title: asset.Name,
      duration: asset.Duration,
    }).catch(() => null);
    if (!match || latest.current.Id !== project) return;
    if (match.Certain) await takeFile(asset, match.Path);
    else setFound((old) => ({ ...old, [asset.Id]: match.Path }));
  };
  const wantedId = wanted?.Id;
  useEffect(() => {
    if (desktop() && ready && !busy && !full && wantedId) lookUp.current();
    // One video at a time: the next one follows when this job is done.
  }, [ready, busy, full, wantedId, modal]);
  const choosing = useRef(false);
  /** Let the user look for files. Nothing is under way meanwhile, and choosing none changes nothing. */
  const chooseFiles = async (one = false) => {
    if (busy || choosing.current) return [];
    choosing.current = true;
    try {
      return await call<string[]>('pick_media', { one });
    } catch (e) {
      fail(errorText(e));
      return [];
    } finally {
      choosing.current = false;
    }
  };
  /** Add files one after another. One that cannot be read does not stop the rest. */
  const addFiles = async (chosen: string[]) => {
    if (!chosen.length) return;
    await run('Importing', async () => {
      const failed: string[] = [];
      for (const path of chosen) {
        try {
          const file = await importFile(undefined, undefined, path);
          try {
            await prepare(file.Asset, file.Path);
          } catch (e) {
            if (errorText(e) === 'Cancelled') throw e;
            // It can be edited and exported all the same. The stage says why it is not shown.
            failed.push(file.Asset.Name + ': ' + errorText(e));
          }
          receive(file);
        } catch (e) {
          if (errorText(e) === 'Cancelled') break;
          failed.push(path.split('/').pop() + ': ' + errorText(e));
        }
      }
      if (failed.length) throw Error(failed.join(' '));
    });
  };
  // Everything else that gets a file is shown to be visible here: projects that were opened, files
  // that were reconnected, and what agents import.
  const unseen =
    !full && p.Assets.find((a) => paths[a.Id] && !showing.current.has(viewKey(a, paths[a.Id])));
  const unseenKey = unseen ? viewKey(unseen, paths[unseen.Id]) : '';
  const lookAt = useRef(async () => {});
  lookAt.current = async () => {
    if (!unseen) return;
    const path = paths[unseen.Id];
    showing.current.add(unseenKey);
    const known = views[unseenKey] ?? (converts(unseen) ? undefined : path);
    const quick = !unseen.Width || unseen.Still || (!!known && (await shows(known)));
    if (quick) setViews((old) => ({ [unseenKey]: known ?? path, ...old }));
    else if (busyNow.current) {
      // Something else began meanwhile. It is looked at again after that.
      showing.current.delete(unseenKey);
      setViews((old) => ({ ...old }));
    } else await run('Making a preview', () => prepare(unseen, path));
  };
  useEffect(() => {
    if (desktop() && ready && !busy && unseenKey) void lookAt.current();
  }, [ready, busy, unseenKey, views]);
  const dropped = useRef((_: string[], _at?: { x: number; y: number }) => {});
  dropped.current = (files, at) => {
    const project = files.find((f) => f.toLowerCase().endsWith('.cutline'));
    if (project) openFile(project);
    else if (full && at && filesDropped({ ...at, paths: files })) return;
    else if (full) void importIntoFull('file.import', { paths: files });
    else void addFiles(files);
  };
  const fileCommand = useRef((_: string) => {});
  fileCommand.current = (command) => {
    if (command === 'opened') openedFile().catch((e) => fail(errorText(e)));
    else if (modal && modal !== 'projects') return;
    else if (command === 'open') openFile();
    else saveFile(command === 'save-as');
  };
  useEffect(() => {
    if (!desktop() || !ready) return undefined;
    // A project opened from the Finder may have started the app.
    fileCommand.current('opened');
    const unsub = listen<string>('file-command', ({ payload }) => fileCommand.current(payload));
    return () => {
      unsub.then((f) => f()).catch(() => {});
    };
  }, [ready]);
  useEffect(() => {
    if (!desktop()) return undefined;
    // Files dragged in from the Finder arrive as an app event, with their paths.
    type Drag = { paths: string[]; position: { x: number; y: number } };
    let top = 0;
    const measure = () =>
      call<number>('page_top', { viewport: window.innerHeight * appearance().zoom })
        .then((next) => (top = next))
        .catch(() => {});
    const events = [
      listen('tauri://drag-enter', () => {
        void measure();
        hover(true);
      }),
      listen<Drag>('tauri://drag-over', ({ payload }) => filesOver(onPage(payload.position, top))),
      listen('tauri://drag-leave', () => {
        hover(false);
        filesOver();
      }),
      listen<Drag>('tauri://drag-drop', ({ payload }) => {
        hover(false);
        const { paths, position } = payload;
        if (paths?.length) void measure().then(() => dropped.current(paths, onPage(position, top)));
      }),
    ];
    return () => events.forEach((u) => u.then((f) => f()).catch(() => {}));
  }, []);
  /** Put a clip of a live recording into the edit. The stream stays on the stage. */
  const takeClip = async (path: string) => {
    if (isFull.current) {
      await importIntoFull('file.import', { paths: [path] });
      return 'Media';
    }
    const file = await importFile(undefined, undefined, path);
    setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path }));
    edit(appendAsset(latest.current, file.Asset));
    return file.Asset.Id;
  };
  const takeLive = useRef((_: string) => {});
  takeLive.current = (path) =>
    void run('Importing', async () => {
      await takeClip(path);
      note('Added to the edit');
    });
  useEffect(() => {
    const add = (event: Event) => takeLive.current((event as CustomEvent<string>).detail);
    const look = (event: Event) => {
      showAgent(true);
      askWatch({ agent: (event as CustomEvent<string>).detail });
    };
    window.addEventListener('cutline-live-add', add);
    window.addEventListener('cutline-watch', look);
    return () => {
      window.removeEventListener('cutline-live-add', add);
      window.removeEventListener('cutline-watch', look);
    };
  }, []);
  /** Say how a source was recorded. It counts once its converted picture can be seen. */
  const setProfile = async (id: string, wanted: string) => {
    const asset = latest.current.Assets.find((a) => a.Id === id);
    if (!asset || busy || choosing.current) return;
    let profile: string | null = wanted;
    if (wanted === 'dlogm') {
      choosing.current = true;
      try {
        profile = await call<string | null>('choose_table');
      } catch (e) {
        fail(errorText(e));
        return;
      } finally {
        choosing.current = false;
      }
    }
    if (profile === null || profile === (asset.Profile ?? '')) return;
    const next = { ...asset, Profile: profile };
    await run('Making a preview', async () => {
      if (paths[id]) await prepare(next, paths[id]);
      const now = latest.current;
      edit({ ...now, Assets: now.Assets.map((a) => (a.Id === id ? next : a)) });
    });
  };
  const removeMedia = (id: string) => {
    const kept = p.Clips.filter((c) => c.AssetId !== id);
    edit(withClips({ ...p, Assets: p.Assets.filter((a) => a.Id !== id) }, kept));
    note('Removed from this project. Your file is untouched.');
  };
  const pick = async (url?: string, replace?: Asset) => {
    const [path] = url ? [] : await chooseFiles(true);
    if (!url && !path) return;
    await run('Importing', async () => {
      const file = await importFile(url, replace, path);
      if (!replace) {
        receive(file);
        return;
      }
      // The same file comes back as it was. Any other file has to be lined up again.
      const same = replace.Linked && file.Asset.Linked;
      if (!replace.YouTube || same) {
        setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path }));
        note('Original reconnected');
      } else if (Math.abs(file.Asset.Duration - replace.Duration) <= 1.5) link(file, 0);
      else {
        // A different length usually means an intro was added or removed.
        stage(file);
        setShift('0');
        resume(modal);
        show('align');
      }
    });
  };
  const choose = (id: string) =>
    pick(
      undefined,
      p.Assets.find((a) => a.Id === id)
    );
  const relink = (id: string) => {
    if (!found[id] || paths[id]) {
      choose(id);
      return;
    }
    compare(id);
    resume(modal);
    show('found');
  };
  const addFromYouTube = (video: Playback, start: number, end: number) => {
    try {
      edit(addYouTube(latest.current, video, start, end));
      note('Clip added to the timeline');
    } catch (e) {
      fail(errorText(e));
    }
  };
  /** A finished export of the full editor can be reviewed and uploaded like any other. */
  const keepExport = (path: string) =>
    call<Receipt>('engine_exported', { project: latest.current.Id, path });
  const showExport = async (path: string) => {
    try {
      const file = await keepExport(path);
      if (/\.(mp4|mp3)$/i.test(path)) {
        review(file);
        show('export');
      } else note('Exported ' + path.split('/').pop());
    } catch (e) {
      fail(errorText(e));
    }
  };
  // The full editor opens its export window from its own menus, and exports of its queue are kept
  // like any other.
  useEffect(() => {
    const open = () => {
      review(undefined);
      show('export');
    };
    const keep = (event: Event) =>
      void keepExport((event as CustomEvent<string>).detail).catch((e) => fail(errorText(e)));
    window.addEventListener('cutline-export', open);
    window.addEventListener('cutline-exported', keep);
    return () => {
      window.removeEventListener('cutline-export', open);
      window.removeEventListener('cutline-exported', keep);
    };
  });
  const openFull = async () => {
    if (isFull.current && readEngine().sequence) return;
    // It is rebuilt with the originals, so they have to be known first.
    while (checkingNow.current) await new Promise((next) => setTimeout(next, 200));
    clock.stop();
    setFull(true);
    // The first time, the whole edit is rebuilt there.
    for (let tries = 0; tries < 300; tries += 1) {
      await new Promise((next) => setTimeout(next, 200));
      const { state, sequence } = readEngine();
      if (sequence && state?.path?.includes(latest.current.Id)) return;
    }
    throw Error('The full editor did not open.');
  };
  const exportFull = async (format: string, rangeOnly: boolean) => {
    const kind = { mp4: 'h264', mp3: 'mp3' }[format];
    if (!kind) throw Error('format must be mp4 or mp3.');
    const path = await call<string>('engine_new_path', { name: latest.current.Name, format });
    // Captions are in the picture the agent looks at, so they are in the file as well.
    const file = await exportTo(path, {
      format: kind,
      range: rangeOnly ? 'inOut' : 'entire',
      burnCaptions: true,
    });
    return (await keepExport(file)).Path;
  };
  const playFull = async (action: string, time?: number) => {
    if (action === 'pause') await pause();
    else {
      if (time !== undefined) await seek(time);
      if (action === 'play') await play();
      else if (time === undefined) throw Error('time is required.');
    }
  };
  // Menus of the full editor lead to the same export window.
  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (id !== 'file.exportMedia' && id !== 'export.quick' && id !== 'export.queue.add') return;
      event.stopImmediatePropagation();
      review(undefined);
      show('export');
    };
    window.addEventListener('cutline-command', open, true);
    return () => window.removeEventListener('cutline-command', open, true);
  }, []);
  useAgentTools({
    project: () => latest.current,
    paths,
    clock,
    waiting: !!modal,
    busy,
    setBusy: nowBusy,
    setMode,
    // An agent's tool can have waited past the start of an update. It hears that it was refused.
    edit: (next) => {
      unfrozen();
      edit(next);
    },
    restore,
    receive,
    takeClip,
    reconnect: (file) => setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path })),
    link,
    note,
    full,
    openFull,
    exportFull,
    playFull,
    undoFull: async (forward) => {
      const { result } = await ask<{ result: { undone?: string; redone?: string } }>('run', {
        command: forward ? 'edit.redo' : 'edit.undo',
      });
      return result;
    },
    startNew: async () => {
      await writes.current;
      newProject();
    },
  });
  const newer = noticed(useUpdate());
  /** What an update would lose. Asked once the last changes are written down. */
  const facts = async () => {
    await writes.current;
    const live = readLive();
    return {
      saved: savedNow.current,
      busy: busyNow.current,
      recording: running(live.recording),
      clips: live.saving,
      exports: unfinished(),
      taking: !!readEngine().taking,
      unsaved: unsavedWork(),
    };
  };
  useEffect(() => watchUpdates(), []);
  useEffect(() => {
    // The Help menu of the full editor and the settings lead here.
    const open = () => {
      show('update');
      if (readUpdate().stage === 'idle') void checkUpdate(true);
    };
    window.addEventListener('cutline-update', open);
    return () => window.removeEventListener('cutline-update', open);
  }, []);
  const send = (cut: Project, format: string, publish?: Publish, existing?: Receipt) => {
    const projectId = p.Id;
    show('');
    run(existing ? 'Uploading' : 'Rendering', async () => {
      const file =
        existing ?? (await call<Receipt>('export_media', { project: cut, format, auto: false }));
      if (publish) {
        nowBusy('Uploading');
        update(null);
        try {
          const id = await upload(file.Id, publish);
          note('YouTube accepted video ' + id + ' for processing.');
        } catch (e) {
          review(file);
          if (projectId === latest.current.Id) show('export');
          throw e;
        }
      } else if (projectId === latest.current.Id) {
        review(file);
        show('export');
      }
    });
  };
  const getUrl = useCallback(
    (id: string) => {
      const asset = p.Assets.find((a) => a.Id === id);
      return media((asset && views[viewKey(asset, paths[id])]) ?? paths[id]);
    },
    [paths, views, p.Assets]
  );
  /** Why an original is not on the stage, and whether trying again can help. */
  const getNotice = useCallback(
    (id: string) => {
      const asset = p.Assets.find((a) => a.Id === id);
      if (!asset || (asset.YouTube && !asset.Linked)) return undefined;
      if (!paths[id]) return checking ? { text: 'Checking the original…' } : undefined;
      const key = viewKey(asset, paths[id]);
      if (making === key) return { text: 'Making a preview…' };
      if (!problems[key])
        return converts(asset) && !views[key] ? { text: 'Making a preview…' } : undefined;
      const retry = () => void prepareAgain.current(asset, paths[id]);
      return { text: problems[key], retry };
    },
    [paths, views, problems, checking, making, p.Assets]
  );
  const openExport = () => {
    looked.current.clear();
    review(undefined);
    show('export');
  };
  const close = () => show('');
  const linking = pending && p.Assets.find((a) => a.Id === pending.Asset.Id);
  const compared = p.Assets.find((a) => a.Id === comparing);
  const firstMoment =
    (p.Clips.find((c) => c.AssetId === linking?.Id)?.Offset ?? 0) - (linking?.Shift ?? 0);
  const openProjects = () =>
    run('Opening projects', async () => {
      await writes.current;
      list(await projects<Summary[]>('list'));
      setHidden(hiddenProjects());
      setShowHidden(false);
      show('projects');
    });
  function newProject() {
    if (frozen()) return fail(SHUT);
    const freshProject = blank();
    latest.current = freshProject;
    setHistory(fresh(freshProject));
    setPaths({});
    setFull(false);
    setMode('youtube');
    save(freshProject);
    show('');
  }
  const measured = progress?.Percent ?? null;
  if (!ready)
    return (
      // Drawn before the theme is there, so it brings its own colour.
      <div style={{ height: '100dvh', background: '#111419' }} />
    );
  return (
    <Stack
      data-app=""
      sx={{
        height: '100dvh',
        overflow: 'hidden',
        bgcolor: 'background.default',
        userSelect: 'none',
      }}
    >
      <Box
        component="header"
        sx={{
          display: 'grid',
          // Equal sides keep the name in the middle of the window while there is room.
          gridTemplateColumns: 'minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr)',
          alignItems: 'center',
          columnGap: 1.5,
          px: 2,
          height: 62,
          flexShrink: 0,
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Stack direction="row" spacing={0.7} alignItems="center">
            <Box component="img" src="/cutline.svg" width={35} alt="" />
            <Typography sx={{ fontWeight: 800, fontSize: 19, letterSpacing: -0.6 }}>
              Cutline
            </Typography>
          </Stack>
          <Divider flexItem orientation="vertical" sx={{ height: 24, alignSelf: 'center' }} />
          <Button
            color="inherit"
            size="small"
            onClick={openProjects}
            disabled={!!busy}
            startIcon={<Icon icon="material-symbols:folder-open-rounded" />}
          >
            Projects
          </Button>
          <Tooltip title="Save the edit and its media as one file (⌘S)">
            <span>
              <Button
                color="inherit"
                size="small"
                onClick={() => saveFile()}
                disabled={!!busy}
                startIcon={<Icon icon="material-symbols:save-outline-rounded" />}
              >
                Save
              </Button>
            </span>
          </Tooltip>
          <Stack direction="row">
            <Action
              label={
                full && engine.state?.undo ? 'Undo ' + engine.state.undo + ' (⌘Z)' : 'Undo (⌘Z)'
              }
              disabled={full ? !engine.state?.undo : !history.past.length}
              icon="material-symbols:undo-rounded"
              action={() => (full ? void undo() : restore(false))}
            />
            <Action
              label={
                full && engine.state?.redo ? 'Redo ' + engine.state.redo + ' (⇧⌘Z)' : 'Redo (⇧⌘Z)'
              }
              disabled={full ? !engine.state?.redo : !history.future.length}
              icon="material-symbols:redo-rounded"
              action={() => (full ? void redo() : restore(true))}
            />
          </Stack>
        </Stack>
        <Stack direction="row" alignItems="center" spacing={0.6} sx={{ minWidth: 0 }}>
          <InputBase
            inputProps={{ 'aria-label': 'Project name', maxLength: 100 }}
            value={p.Name}
            onChange={(e) => edit({ ...p, Name: e.target.value })}
            onBlur={() => {
              if (!p.Name.trim()) edit({ ...p, Name: 'Untitled project' });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            sx={{
              fontSize: 14,
              fontWeight: 650,
              width: Math.min(32, Math.max(11, p.Name.length + 3)) + 'ch',
              minWidth: 0,
              borderRadius: 1,
              '& input': { textAlign: 'center', textOverflow: 'ellipsis' },
              '&:hover,&:focus-within': { bgcolor: 'action.hover' },
            }}
          />
          <Tooltip title={saved}>
            <span style={{ display: 'inline-flex' }}>
              <Icon
                icon="material-symbols:check-circle-outline-rounded"
                width={16}
                sx={{
                  color:
                    saved === 'Save failed'
                      ? 'error.main'
                      : saved === 'Saved on Mac'
                        ? 'primary.main'
                        : 'text.secondary',
                }}
              />
            </span>
          </Tooltip>
        </Stack>
        <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="flex-end">
          <LiveButton
            onOpen={() =>
              full
                ? window.dispatchEvent(new CustomEvent('cutline-panel', { detail: 'youtube' }))
                : setMode('youtube')
            }
          />
          <Button
            color={full ? 'primary' : 'inherit'}
            variant={full ? 'soft' : 'text'}
            aria-pressed={full}
            size="small"
            disabled={!!busy}
            title="Effects, colour, keyframes, sound mixing, captions and more"
            onClick={() => {
              if (full) note('This is the simple edit from before. Changes here stay here.');
              clock.stop();
              setFull(!full);
            }}
            startIcon={<Icon icon="material-symbols:tune-rounded" />}
          >
            Full editor
          </Button>
          <Action
            label="Settings"
            icon="material-symbols:settings-outline-rounded"
            action={openSettings}
          />
          <Button
            color={agentOpen ? 'primary' : 'inherit'}
            variant={agentOpen ? 'soft' : 'text'}
            aria-pressed={agentOpen}
            size="small"
            onClick={() => showAgent(!agentOpen)}
            startIcon={<Icon icon="material-symbols:terminal-rounded" />}
          >
            Terminal
          </Button>
          <Button
            variant="contained"
            color="primary"
            sx={{ px: 2.25 }}
            disabled={(full ? !engine.state?.duration : !p.Clips.length) || !!busy}
            onClick={openExport}
            startIcon={<Icon icon="material-symbols:ios-share-rounded" />}
          >
            Export
          </Button>
        </Stack>
      </Box>
      <Stack direction="row" sx={{ flex: 1, minHeight: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {full ? (
            <ProEditor
              key={p.Id}
              project={p}
              paths={paths}
              leave={() => setFull(false)}
              onSaved={setSaved}
              paused={!!modal}
              compact={compact}
            />
          ) : (
            <Editor
              key={p.Id}
              project={p}
              clock={clock}
              compact={compact}
              onChange={edit}
              mediaUrl={getUrl}
              notice={getNotice}
              onProfile={(id, profile) => void setProfile(id, profile)}
              onRelink={relink}
              onImport={() => void chooseFiles().then(addFiles)}
              onLinkImport={() => show('link')}
              onRemove={removeMedia}
              onExport={openExport}
              onDiscover={() => setMode('youtube')}
              undo={() => restore(false)}
              redo={() => restore(true)}
              canUndo={!!history.past.length}
              canRedo={!!history.future.length}
              paused={!!modal}
              mode={mode}
              onMode={setMode}
              onYouTube={addFromYouTube}
              onWatch={(video, time) =>
                browse({ setMode }, { video, time }).catch((e) => fail(errorText(e)))
              }
            />
          )}
        </Box>
        <AgentPanel
          open={agentOpen}
          width={agentWidth}
          onWidth={(pixels) => {
            // Kept as it can be shown, so dragging back answers at once.
            const next = pixels && widthIn(Math.max(1, pixels), room);
            chooseWidth(next);
            keepWidth(next);
          }}
          watch={watch}
          close={() => showAgent(false)}
        />
      </Stack>
      {modal === 'settings' && <Settings close={() => show(settingsFrom)} />}
      {modal === 'update' && <UpdateWindow close={close} facts={facts} />}
      <Snackbar open={!!newer && !modal} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Alert severity="info" icon={false}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="subtitle2">{`Cutline ${newer} is out`}</Typography>
            <Button color="inherit" size="small" onClick={() => show('update')}>
              What’s new
            </Button>
            <Button
              size="small"
              variant="contained"
              color="primary"
              onClick={() => {
                show('update');
                if (!readUpdate().answer?.Off) void installUpdate(facts);
              }}
            >
              Update
            </Button>
            <Button color="inherit" size="small" onClick={() => chooseUpdate({ later: newer! })}>
              Later
            </Button>
          </Stack>
        </Alert>
      </Snackbar>
      {modal === 'projects' && (
        <Sheet title="Projects on this Mac" close={close}>
          <Button variant="contained" color="primary" onClick={newProject} disabled={!!busy}>
            New project
          </Button>
          <Button variant="outlined" color="inherit" onClick={() => openFile()} disabled={!!busy}>
            Open project file…
          </Button>
          {summary
            .filter((s) => showHidden || !hidden.includes(s.Id))
            .map((s) => (
              <Stack key={s.Id} direction="row" spacing={1} alignItems="center">
                <Button
                  fullWidth
                  onClick={() => run('Opening project', () => openChecked(s.Id))}
                  disabled={!!busy}
                  color={s.Id === p.Id ? 'primary' : 'inherit'}
                  sx={{ justifyContent: 'space-between', gap: 2, minWidth: 0 }}
                >
                  <Typography translate="no" noWrap variant="subtitle2">
                    {s.Name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(s.Updated * 1000).toLocaleString()}
                  </Typography>
                </Button>
                <Action
                  label={
                    hidden.includes(s.Id) ? `List ${s.Name} again` : `Take ${s.Name} off this list`
                  }
                  icon={
                    hidden.includes(s.Id)
                      ? 'material-symbols:visibility-off-outline-rounded'
                      : 'material-symbols:visibility-outline-rounded'
                  }
                  action={() => setHidden(hideProject(s.Id, !hidden.includes(s.Id)))}
                />
              </Stack>
            ))}
          {summary.some((s) => hidden.includes(s.Id)) && (
            <Button color="inherit" onClick={() => setShowHidden(!showHidden)}>
              {showHidden ? 'Hide the ones taken off' : 'Show the ones taken off'}
            </Button>
          )}
          {!summary.length && (
            <Typography color="text.secondary">
              Your first edit will be saved here automatically.
            </Typography>
          )}
        </Sheet>
      )}
      {modal === 'version' && version && (
        <Sheet title="Which version do you want?" close={close}>
          <Typography variant="body2" color="text.secondary">
            “{version.Name}” is already on this Mac and is different from this file.
          </Typography>
          {[
            { label: 'Open the one on this Mac', at: version.Updated, choice: 'here' },
            { label: 'Open the file as a copy', at: version.Saved, choice: 'copy' },
          ].map((o) => (
            <Button
              key={o.choice}
              color="inherit"
              variant="outlined"
              disabled={!!busy}
              onClick={() => openFile(version.Path, o.choice)}
              sx={{ justifyContent: 'space-between', gap: 2 }}
            >
              {o.label}
              <Typography variant="caption" color="text.secondary">
                {new Date(o.at * 1000).toLocaleString()}
              </Typography>
            </Button>
          ))}
        </Sheet>
      )}
      {dropping && (
        <Box
          sx={{
            position: 'fixed',
            inset: 0,
            zIndex: 1400,
            display: 'grid',
            placeItems: full ? 'start center' : 'center',
            pointerEvents: 'none',
            border: '2px solid',
            borderColor: 'primary.main',
            color: 'common.white',
            // In the full editor the timeline has to stay visible, as files can land on it.
            bgcolor: full ? 'transparent' : 'rgba(17,20,25,0.72)',
          }}
        >
          <Typography
            variant={full ? 'subtitle2' : 'h5'}
            sx={
              full
                ? { mt: 1.5, px: 2, py: 0.75, borderRadius: 1, bgcolor: 'rgba(17,20,25,0.9)' }
                : {}
            }
          >
            {full
              ? 'Drop on the timeline, or anywhere else to add to Media'
              : 'Drop to add to your project'}
          </Typography>
        </Box>
      )}
      {modal === 'link' && (
        <Sheet title="Add from a link" close={close}>
          <Typography variant="body2" color="text.secondary">
            Paste the direct HTTPS address of a video, audio or picture file you may use.
          </Typography>
          <LinkField disabled={!!busy} onPick={(url) => pick(url)} />
        </Sheet>
      )}
      {modal === 'found' && compared && (
        <Sheet title="Is this the same video?" close={() => show(after)}>
          <Typography variant="body2" color="text.secondary">
            This file on your Mac has the same title and length, but it can be another video of the
            same song or talk. Your edit will show whatever is in the file.
          </Typography>
          <Stack direction="row" spacing={2}>
            <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">
                On YouTube
              </Typography>
              <Box
                component="img"
                alt=""
                src={'https://i.ytimg.com/vi/' + compared.YouTube + '/mqdefault.jpg'}
                sx={{ width: 1, aspectRatio: '16/9', objectFit: 'cover', borderRadius: 1 }}
              />
              <Typography translate="no" variant="caption" noWrap title={compared.Name}>
                {compared.Name}
              </Typography>
            </Stack>
            <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">
                Your file
              </Typography>
              <Box
                component="video"
                src={media(found[comparing]) + '#t=5'}
                controls
                muted
                sx={{ width: 1, aspectRatio: '16/9', borderRadius: 1, bgcolor: '#000' }}
              />
              <Typography variant="caption" noWrap title={found[comparing]}>
                {found[comparing].split('/').pop()}
              </Typography>
            </Stack>
          </Stack>
          <Stack direction="row" justifyContent="flex-end" spacing={1}>
            <Button
              color="inherit"
              disabled={!!busy}
              onClick={() => {
                show(after);
                choose(comparing);
              }}
            >
              Choose another
            </Button>
            <Button
              variant="contained"
              color="primary"
              disabled={!!busy}
              onClick={() => {
                show(after);
                takeFile(compared, found[comparing]);
              }}
            >
              Use this file
            </Button>
          </Stack>
        </Sheet>
      )}
      {modal === 'align' && pending && (
        <Sheet title="Line up your original" close={() => show(after)}>
          <Typography variant="body2" color="text.secondary">
            Your file and the YouTube video have different lengths. Enter how many seconds later
            your file reaches the same moment. Use a minus sign if it gets there earlier.
          </Typography>
          <Box
            component="video"
            ref={(el: HTMLVideoElement | null) => {
              const at = firstMoment + (Number(shift) || 0);
              if (el && Math.abs(el.currentTime - at) > 0.01 && at >= 0) el.currentTime = at;
            }}
            src={media(pending.Path)}
            controls
            sx={{ maxHeight: 280 }}
          />
          <Typography variant="body2">
            This should show {timecode(firstMoment)} of the YouTube video.
          </Typography>
          <TextField
            label="Seconds later in your file"
            value={shift}
            onChange={(e) => setShift(e.target.value)}
          />
          <Button
            variant="contained"
            color="primary"
            disabled={!shift.trim() || !Number.isFinite(Number(shift))}
            onClick={() => {
              link(pending, Number(shift));
              show(after);
            }}
          >
            Link original
          </Button>
        </Sheet>
      )}
      {modal === 'export' && full && !receipt && <ExportPanel close={close} onDone={showExport} />}
      {modal === 'export' && (!full || receipt) && (
        <ExportDialog
          project={p}
          missing={needOriginals(p, paths)}
          files={paths}
          found={found}
          onLink={relink}
          busy={!!busy}
          receipt={receipt}
          close={close}
          settings={openSettings}
          run={send}
        />
      )}
      <Snackbar open={!!busy} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Box
          sx={{
            p: 1.5,
            px: 2,
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 2,
            width: 340,
            boxShadow: 8,
          }}
        >
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="subtitle2">
              {progress?.Stage || busy} {measured === null ? '…' : measured + '%'}
            </Typography>
            {progress && (
              <Button size="small" onClick={() => call('cancel')}>
                Cancel
              </Button>
            )}
          </Stack>
          <LinearProgress
            variant={measured === null ? 'indeterminate' : 'determinate'}
            value={measured ?? 0}
          />
        </Box>
      </Snackbar>
      <Snackbar
        open={!!error || !!message}
        autoHideDuration={error ? 8500 : 4500}
        onClose={() => {
          fail('');
          note('');
        }}
      >
        <Alert
          severity={error ? 'error' : 'success'}
          onClose={() => {
            fail('');
            note('');
          }}
        >
          {error || message}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
