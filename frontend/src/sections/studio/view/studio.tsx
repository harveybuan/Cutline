'use client';

import type { Asset, Project } from '../types';
import type { Marks } from '../../discovery/view/youtube-dock';
import type { Loaded, Status, Publish, Receipt, Summary, Imported } from '../studio-api';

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
import { YouTubeDock } from '../../discovery/view/youtube-dock';
import { ExportDialog } from '../../publishing/view/export-dialog';
import { Sheet, Action, OriginalPicker } from '../studio-controls';
import { blank, timecode, editsText, parseTime, appendAsset } from '../project';
import { call, media, upload, desktop, projects, errorText, importFile } from '../studio-api';

type Modal = 'projects' | 'import' | 'export' | 'settings' | 'align' | '';
type History = { current: Project; past: Project[]; future: Project[] };
/** The original behind a YouTube video, and how far its timing differs from the YouTube copy. */
type Link = { asset: string; shift: number };
const DOCK = 'cutline.youtube';
const fresh = (current: Project): History => ({ current, past: [], future: [] });
export function Studio() {
  const [history, setHistory] = useState(() => fresh(blank()));
  const p = history.current;
  const latest = useRef(p);
  latest.current = p;
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [modal, show] = useState<Modal>('');
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState('Local project');
  const [error, fail] = useState('');
  const [message, note] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, update] = useState<Status | null>(null);
  const [summary, list] = useState<Summary[]>([]);
  const [marks, mark] = useState<Marks>();
  const [links, setLinks] = useState<Record<string, Link>>({});
  const [tube, setTube] = useState(false);
  const [pending, stage] = useState<Imported>();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [receipt, review] = useState<Receipt>();
  const [settingsFrom, back] = useState<Modal>('');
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
      if (!next) return;
      setHistory({
        current: next,
        past: forward ? [...history.past, p] : src.slice(0, -1),
        future: forward ? src.slice(0, -1) : [...history.future, p],
      });
      save(next);
    },
    [history, p, save]
  );
  const openProject = async (id: string) => {
    await writes.current;
    const loaded = await projects<Loaded>('open', id);
    const stored = await projects<string | null>('marks', id);
    setLinks((stored && JSON.parse(stored).links) || {});
    setPaths(loaded.Paths);
    setHistory(fresh(loaded.Project));
    setSaved('Saved on Mac');
    show('');
    review(undefined);
    if (loaded.Project.Assets.some((a) => !loaded.Paths[a.Id]))
      fail('Some originals are offline. Reconnect them in the media bin.');
  };
  const dock = (open: boolean) => {
    setTube(open);
    localStorage.setItem(DOCK, open ? 'open' : 'closed');
  };
  useEffect(() => {
    setTube(desktop() && localStorage.getItem(DOCK) !== 'closed');
  }, []);
  useEffect(() => {
    let active = true;
    if (!desktop()) {
      setReady(true);
      return undefined;
    }
    projects<Summary[]>('list')
      .then(async (entries) => {
        if (active && entries.length) await openProject(entries[0].Id);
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
  const choose = (m?: Marks) => {
    mark(m);
    show('import');
  };
  const receive = (file: Imported, start = 0, end = file.Asset.Duration) => {
    const next = appendAsset(latest.current, file.Asset, start, end);
    setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path }));
    if (marks) {
      const added = {
        ...links,
        [marks.id]: { asset: file.Asset.Id, shift: start - marks.from },
      };
      setLinks(added);
      projects('marks', next.Id, undefined, JSON.stringify({ links: added })).catch((e) =>
        fail(errorText(e))
      );
    }
    edit(next);
    show('');
    stage(undefined);
    mark(undefined);
  };
  const original = (videoId: string) => {
    const link = links[videoId];
    const asset = link && p.Assets.find((a) => a.Id === link.asset);
    return asset && paths[asset.Id] ? { asset, shift: link.shift } : undefined;
  };
  const addFromYouTube = (m: Marks) => {
    const source = original(m.id);
    if (!source) {
      choose(m);
      return;
    }
    try {
      edit(appendAsset(p, source.asset, m.from + source.shift, m.to + source.shift));
      note('Clip added to the timeline');
    } catch (e) {
      fail(errorText(e));
    }
  };
  const pick = (url?: string, replace?: Asset) =>
    run('Importing', async () => {
      const file = await importFile(url, replace);
      if (replace) {
        setPaths((old) => ({ ...old, [file.Asset.Id]: file.Path }));
        note('Original reconnected');
        return;
      }
      if (marks) {
        stage(file);
        setFrom(timecode(marks.from));
        setTo(timecode(marks.to));
        show('align');
      } else receive(file);
    });
  const send = (cut: Project, format: string, publish?: Publish, existing?: Receipt) => {
    const projectId = p.Id;
    show('');
    run(existing ? 'Uploading' : 'Rendering', async () => {
      const file = existing ?? (await call<Receipt>('export_media', { project: cut, format }));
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
  const openProjects = () =>
    run('Opening projects', async () => {
      await writes.current;
      list(await projects<Summary[]>('list'));
      show('projects');
    });
  const newProject = () => {
    const freshProject = blank();
    setHistory(fresh(freshProject));
    setPaths({});
    setLinks({});
    save(freshProject);
    show('');
  };
  if (!ready)
    return (
      <Box sx={{ height: '100dvh', bgcolor: 'background.default' }}>
        <LinearProgress />
      </Box>
    );
  return (
    <Stack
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
          color={tube ? 'primary' : 'inherit'}
          variant={tube ? 'soft' : 'text'}
          aria-pressed={tube}
          size="small"
          onClick={() => dock(!tube)}
          startIcon={
            <Iconify icon="material-symbols:smart-display-rounded" sx={{ color: '#ff6268' }} />
          }
        >
          YouTube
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
      <Box sx={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <Editor
          key={p.Id}
          project={p}
          onChange={edit}
          mediaUrl={getUrl}
          onRelink={(id) =>
            pick(
              undefined,
              p.Assets.find((a) => a.Id === id)
            )
          }
          onImport={() => choose()}
          onExport={openExport}
          onDiscover={() => dock(true)}
          undo={() => restore(false)}
          redo={() => restore(true)}
          canUndo={!!history.past.length}
          canRedo={!!history.future.length}
          paused={!!modal}
          dock={
            tube
              ? (clock) => (
                  <YouTubeDock
                    clock={clock}
                    linked={(id) => !!original(id)}
                    onAdd={addFromYouTube}
                    close={() => dock(false)}
                  />
                )
              : undefined
          }
        />
      </Box>
      {modal === 'settings' && <Settings close={() => show(settingsFrom)} />}
      {modal === 'projects' && (
        <Sheet title="Projects on this Mac" close={close}>
          <Button variant="contained" color="primary" onClick={newProject} disabled={!!busy}>
            New project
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
      {modal === 'import' && (
        <Sheet title={marks ? 'Link original footage' : 'Import media'} close={close}>
          {marks && (
            <Alert severity="info">
              You marked {timecode(marks.from)} – {timecode(marks.to)}. Check the match before
              adding this clip.
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary">
            Choose video or audio on your Mac, or download a file you have permission to use from a
            direct HTTPS address.
          </Typography>
          <OriginalPicker disabled={!!busy} onPick={(url) => pick(url)} />
          {marks &&
            p.Assets.filter((a) => paths[a.Id]).map((a) => (
              <Button
                key={a.Id}
                onClick={() => {
                  stage({ Asset: a, Path: paths[a.Id] });
                  setFrom(timecode(marks.from));
                  setTo(timecode(marks.to));
                  show('align');
                }}
              >
                Use {a.Name}
              </Button>
            ))}
        </Sheet>
      )}
      {modal === 'align' && pending && (
        <Sheet title="Check the marked range" close={close}>
          <Box
            component="video"
            src={media(pending.Path)}
            controls
            sx={{ maxHeight: 280 }}
            onLoadedMetadata={(e) => {
              if (parseTime(from) < pending.Asset.Duration)
                e.currentTarget.currentTime = parseTime(from);
            }}
          />
          <Typography variant="body2">
            {pending.Asset.Name} · {timecode(pending.Asset.Duration)}
          </Typography>
          <Stack direction="row" spacing={2}>
            <TextField label="In" value={from} onChange={(e) => setFrom(e.target.value)} />
            <TextField label="Out" value={to} onChange={(e) => setTo(e.target.value)} />
          </Stack>
          <Button
            variant="contained"
            color="primary"
            onClick={() => {
              try {
                receive(pending, parseTime(from), parseTime(to));
              } catch (e) {
                fail(errorText(e));
              }
            }}
          >
            Add range to timeline
          </Button>
        </Sheet>
      )}
      {modal === 'export' && (
        <ExportDialog
          project={p}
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
