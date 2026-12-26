'use client';

import type { Asset, Project } from '../types';
import type { Mode } from '../../editor/editor-preview';
import type { Playback } from '../../discovery/view/youtube-browser';
import type { Loaded, Opened, Status, Publish, Receipt, Summary, Imported } from '../studio-api';

import { listen } from '@tauri-apps/api/event';
import { useRef, useState, useEffect, useCallback } from 'react';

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

import { Iconify } from 'src/components/iconify';

import { Settings } from './settings';
import { Editor } from '../../editor/view/editor';
import { EditorClock } from '../../editor/editor-clock';
import { withClips } from '../../editor/editor-timeline';
import { AgentPanel } from '../../agent/view/agent-panel';
import { Sheet, Action, LinkField } from '../studio-controls';
import { ExportDialog } from '../../publishing/view/export-dialog';
import { browse, useAgentTools } from '../../agent/use-agent-tools';
import { call, media, upload, desktop, projects, errorText, importFile } from '../studio-api';
import {
  blank,
  timecode,
  editsText,
  addYouTube,
  appendAsset,
  linkOriginal,
  needOriginals,
} from '../project';

type Modal = 'projects' | 'link' | 'export' | 'settings' | 'align' | 'version' | '';
type History = { current: Project; past: Project[]; future: Project[] };
const fresh = (current: Project): History => ({ current, past: [], future: [] });
export function Studio() {
  const [history, setHistory] = useState(() => fresh(blank()));
  const p = history.current;
  const latest = useRef(p);
  latest.current = p;
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [modal, show] = useState<Modal>('');
  const [clock] = useState(() => new EditorClock());
  const [agentOpen, showAgent] = useState(false);
  const [dropping, hover] = useState(false);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState('Local project');
  const [error, fail] = useState('');
  const [message, note] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, update] = useState<Status | null>(null);
  const [summary, list] = useState<Summary[]>([]);
  const [mode, setMode] = useState<Mode>('edit');
  const [pending, stage] = useState<Imported>();
  const [shift, setShift] = useState('0');
  const [after, resume] = useState<Modal>('');
  const [receipt, review] = useState<Receipt>();
  const [settingsFrom, back] = useState<Modal>('');
  const [version, setVersion] = useState<Opened>();
  const writes = useRef(Promise.resolve());
  const ticket = useRef(0);
  const save = useCallback((project: Project) => {
    if (!desktop()) return;
    const id = ++ticket.current;
    setSaved('Saving…');
    writes.current = writes.current
      .then(() => projects('save', project.Id, project))
      .then(() => {
        if (ticket.current === id) setSaved('Saved on Mac');
      })
      .catch((e) => {
        if (ticket.current === id) {
          setSaved('Save failed');
          fail(errorText(e));
        }
      });
  }, []);
  const edit = useCallback(
    (next: Project) => {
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
      const next = src.at(-1);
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
    const loaded = await projects<Loaded>('open', id);
    setPaths(loaded.Paths);
    setHistory(fresh(loaded.Project));
    setSaved('Saved on Mac');
    show('');
    review(undefined);
    // An empty project starts at YouTube. Otherwise nothing loads from it until it is needed.
    setMode(loaded.Project.Clips.length ? 'edit' : 'youtube');
    if (loaded.Project.Assets.some((a) => !a.YouTube && !loaded.Paths[a.Id]))
      fail('Some originals are offline. Reconnect them in the media bin.');
  };
  useEffect(() => {
    let active = true;
    if (!desktop()) {
      setReady(true);
      return undefined;
    }
    projects<Summary[]>('list')
      .then(async (entries) => {
        if (!active) return;
        if (entries.length) await openProject(entries[0].Id);
        else setMode('youtube');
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
        else if (!modal) restore(payload === 'redo');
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
      restore(e.shiftKey);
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
    if (busy) {
      fail('Finish or cancel your current job first.');
      return;
    }
    setBusy(label);
    fail('');
    try {
      await fn();
    } catch (e) {
      if (errorText(e) !== 'Cancelled') fail(errorText(e));
    } finally {
      setBusy('');
      update(null);
    }
  };
  const openSettings = () => {
    back(modal);
    show('settings');
  };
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
      if (found.Id) await openProject(found.Id);
      else {
        setVersion(found);
        show('version');
      }
    });
  const openedFile = async () => {
    const path = await call<string | null>('opened_file');
    if (path) await openFile(path);
  };
  const link = (file: Imported, by: number) => {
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
    note('Original linked');
  };
  /** Add files one after another. One that cannot be read does not stop the rest. */
  const addFiles = (choose: () => Promise<string[]>) =>
    run('Importing', async () => {
      const chosen = await choose();
      const failed: string[] = [];
      for (const path of chosen) {
        try {
          receive(await importFile(undefined, undefined, path));
        } catch (e) {
          if (errorText(e) === 'Cancelled') break;
          failed.push(path.split('/').pop() + ': ' + errorText(e));
        }
      }
      if (failed.length) throw Error(failed.join(' '));
    });
  const dropped = useRef((_: string[]) => {});
  dropped.current = (files) => {
    const project = files.find((f) => f.toLowerCase().endsWith('.cutline'));
    if (project) openFile(project);
    else addFiles(async () => files);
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
    const events = [
      listen('tauri://drag-enter', () => hover(true)),
      listen('tauri://drag-leave', () => hover(false)),
      listen<{ paths: string[] }>('tauri://drag-drop', ({ payload }) => {
        hover(false);
        if (payload.paths?.length) dropped.current(payload.paths);
      }),
    ];
    return () => events.forEach((u) => u.then((f) => f()).catch(() => {}));
  }, []);
  const removeMedia = (id: string) => {
    const kept = p.Clips.filter((c) => c.AssetId !== id);
    edit(withClips({ ...p, Assets: p.Assets.filter((a) => a.Id !== id) }, kept));
    note('Removed from this project. Your file is untouched.');
  };
  const pick = (url?: string, replace?: Asset) =>
    run('Importing', async () => {
      const file = await importFile(url, replace);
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
  const relink = (id: string) =>
    pick(
      undefined,
      p.Assets.find((a) => a.Id === id)
    );
  const addFromYouTube = (video: Playback, start: number, end: number) => {
    try {
      edit(addYouTube(latest.current, video, start, end));
      note('Clip added to the timeline');
    } catch (e) {
      fail(errorText(e));
    }
  };
  useAgentTools({
    project: () => latest.current,
    paths,
    clock,
    waiting: !!modal,
    busy,
    setBusy,
    setMode,
    edit,
    restore,
    receive,
    reconnect: (file) => setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path })),
    link,
    note,
    startNew: async () => {
      await writes.current;
      newProject();
    },
  });
  const send = (cut: Project, format: string, publish?: Publish, existing?: Receipt) => {
    const projectId = p.Id;
    show('');
    run(existing ? 'Uploading' : 'Rendering', async () => {
      const file =
        existing ?? (await call<Receipt>('export_media', { project: cut, format, auto: false }));
      if (publish) {
        setBusy('Uploading');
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
  const getUrl = useCallback((id: string) => media(paths[id]), [paths]);
  const openExport = () => {
    review(undefined);
    show('export');
  };
  const close = () => show('');
  const linking = pending && p.Assets.find((a) => a.Id === pending.Asset.Id);
  const firstMoment =
    (p.Clips.find((c) => c.AssetId === linking?.Id)?.Offset ?? 0) - (linking?.Shift ?? 0);
  const openProjects = () =>
    run('Opening projects', async () => {
      await writes.current;
      list(await projects<Summary[]>('list'));
      show('projects');
    });
  function newProject() {
    const freshProject = blank();
    latest.current = freshProject;
    setHistory(fresh(freshProject));
    setPaths({});
    setMode('youtube');
    save(freshProject);
    show('');
  }
  if (!ready)
    return (
      <Box sx={{ height: '100dvh', bgcolor: 'background.default' }}>
        <LinearProgress />
      </Box>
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
      <Stack
        direction="row"
        spacing={1.5}
        alignItems="center"
        sx={{
          px: 2,
          height: 62,
          flexShrink: 0,
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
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
          startIcon={<Iconify icon="material-symbols:folder-open-rounded" />}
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
              startIcon={<Iconify icon="material-symbols:save-outline-rounded" />}
            >
              Save
            </Button>
          </span>
        </Tooltip>
        <Stack direction="row">
          <Action
            label="Undo (⌘Z)"
            disabled={!history.past.length}
            icon="material-symbols:undo-rounded"
            action={() => restore(false)}
          />
          <Action
            label="Redo (⇧⌘Z)"
            disabled={!history.future.length}
            icon="material-symbols:redo-rounded"
            action={() => restore(true)}
          />
        </Stack>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="center"
          spacing={0.6}
          sx={{ flex: 1, minWidth: 0 }}
        >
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
              maxWidth: '80%',
              borderRadius: 1,
              '& input': { textAlign: 'center', textOverflow: 'ellipsis' },
              '&:hover,&:focus-within': { bgcolor: 'action.hover' },
            }}
          />
          <Tooltip title={saved}>
            <span>
              <Iconify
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
        <Action
          label="YouTube settings"
          icon="material-symbols:settings-outline-rounded"
          action={openSettings}
        />
        <Button
          color={agentOpen ? 'primary' : 'inherit'}
          variant={agentOpen ? 'soft' : 'text'}
          aria-pressed={agentOpen}
          size="small"
          onClick={() => showAgent(!agentOpen)}
          startIcon={<Iconify icon="material-symbols:terminal-rounded" />}
        >
          Terminal
        </Button>
        <Button
          variant="contained"
          color="primary"
          sx={{ px: 2.25 }}
          disabled={!p.Clips.length || !!busy}
          onClick={openExport}
          startIcon={<Iconify icon="material-symbols:ios-share-rounded" />}
        >
          Export
        </Button>
      </Stack>
      <Stack direction="row" sx={{ flex: 1, minHeight: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Editor
            key={p.Id}
            project={p}
            clock={clock}
            compact={agentOpen}
            onChange={edit}
            mediaUrl={getUrl}
            onRelink={relink}
            onImport={() => addFiles(() => call<string[]>('pick_media'))}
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
        </Box>
        <AgentPanel open={agentOpen} close={() => showAgent(false)} />
      </Stack>
      {modal === 'settings' && <Settings close={() => show(settingsFrom)} />}
      {modal === 'projects' && (
        <Sheet title="Projects on this Mac" close={close}>
          <Button variant="contained" color="primary" onClick={newProject} disabled={!!busy}>
            New project
          </Button>
          <Button variant="outlined" color="inherit" onClick={() => openFile()} disabled={!!busy}>
            Open project file…
          </Button>
          {summary.map((s) => (
            <Button
              key={s.Id}
              onClick={() => run('Opening project', () => openProject(s.Id))}
              disabled={!!busy}
              color={s.Id === p.Id ? 'primary' : 'inherit'}
              sx={{ justifyContent: 'space-between', gap: 2 }}
            >
              <Typography noWrap variant="subtitle2">
                {s.Name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {new Date(s.Updated * 1000).toLocaleString()}
              </Typography>
            </Button>
          ))}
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
            placeItems: 'center',
            pointerEvents: 'none',
            border: '2px solid',
            borderColor: 'primary.main',
            bgcolor: 'rgba(17,20,25,0.72)',
          }}
        >
          <Typography variant="h5">Drop to add to your project</Typography>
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
      {modal === 'export' && (
        <ExportDialog
          project={p}
          missing={needOriginals(p, paths)}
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
              {progress?.Stage || busy} {progress?.Percent ? progress.Percent + '%' : '…'}
            </Typography>
            {progress && (
              <Button size="small" onClick={() => call('cancel')}>
                Cancel
              </Button>
            )}
          </Stack>
          <LinearProgress
            variant={progress?.Percent ? 'determinate' : 'indeterminate'}
            value={progress?.Percent || 0}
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
