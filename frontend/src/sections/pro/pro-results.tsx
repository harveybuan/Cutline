// The extra windows about files: their properties, missing ones and collecting all of them, and
// older versions of the edit.
import type { BinItem } from './engine-types';
import type { Version } from './pro-versions-model';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { filesOf } from './pro-tree';
import { openWindow } from './pro-windows';
import { useVideos } from './pro-youtube';
import { mediaExtensions } from './pro-forms';
import { Sheet } from '../studio/studio-controls';
import type { Lost } from './pro-session';
import { versions, lostWork, recoverWork, restoreVersion } from './pro-session';
import { Pick, useQuery, perform } from './pro-fields';
import { call, errorText } from '../studio/studio-api';
import { plain, query, notify, useEngine, pickFiles, pickFolder } from './engine';

export const reveal = (item: number) =>
  call('engine_reveal', { item }).catch((e) => notify(plain(errorText(e)), true));
export const showProperties = (items: number[]) => openWindow('properties', items);

export const size = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;

type Properties = {
  item: number;
  name: string;
  path?: string;
  type: string;
  offline: boolean;
  container?: string;
  fileSize?: number;
  dataRateKbps?: number;
  startTimecode?: string | null;
  duration?: { timecode: string };
  video?: {
    codec: string;
    width: number;
    height: number;
    frameRateLabel: string;
    pixelFormat: string;
    pixelAspectRatio: string;
    color: string;
    alpha: boolean;
    bitrate?: number;
  } | null;
  audio?: { codec: string; sampleRate: number; channels: number } | null;
};
export const linesOf = (p: Properties): [string, string][] =>
  (
    [
      ['Place', p.path],
      ['Kind', p.offline ? 'File missing' : p.type],
      ['Container', p.container],
      ['Size of the file', p.fileSize && size(p.fileSize)],
      ['Length', p.duration?.timecode],
      ['Starts at', p.startTimecode],
      ['Data rate', p.dataRateKbps && `${(p.dataRateKbps / 1000).toFixed(1)} Mbit/s`],
      [
        'Picture',
        p.video &&
          `${p.video.width} × ${p.video.height}, ${p.video.frameRateLabel} frames per second`,
      ],
      ['Picture format', p.video && `${p.video.codec}, ${p.video.pixelFormat}`],
      ['Pixel shape', p.video?.pixelAspectRatio],
      ['Colour', p.video?.color],
      ['See-through', p.video && (p.video.alpha ? 'Yes' : 'No')],
      [
        'Sound',
        p.audio &&
          `${p.audio.codec}, ${p.audio.sampleRate} per second, ${p.audio.channels} channels`,
      ],
    ] as [string, unknown][]
  )
    .filter(([, value]) => value)
    .map(([name, value]) => [name, String(value)]);

export function PropertiesWindow({ items, close }: { items?: number[]; close: () => void }) {
  const found = useQuery<Properties[]>('file.mediaProperties', items ? { items } : {});
  return (
    <Sheet title="Properties" close={close}>
      {!found?.length && (
        <Typography variant="body2">Choose files in the project or clips in the edit.</Typography>
      )}
      {found?.map((p) => (
        <Box key={p.item}>
          <Typography variant="subtitle2">{p.name}</Typography>
          <Box
            component="dl"
            sx={{ m: 0, display: 'grid', gridTemplateColumns: '130px 1fr', gap: 0.5, fontSize: 13 }}
          >
            {linesOf(p).map(([name, value]) => (
              <Box key={name} sx={{ display: 'contents' }}>
                <Box component="dt" sx={{ color: 'text.secondary' }}>
                  {name}
                </Box>
                <Box component="dd" sx={{ m: 0, overflowWrap: 'anywhere', userSelect: 'text' }}>
                  {value}
                </Box>
              </Box>
            ))}
          </Box>
          {p.path && !p.offline && (
            <Button size="small" onClick={() => void reveal(p.item)}>
              Show in Finder
            </Button>
          )}
        </Box>
      ))}
    </Sheet>
  );
}

type Missing = { item: number; name: string; path: string };
export function MissingWindow({ close }: { close: () => void }) {
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const found = useQuery<{ missing: Missing[] }>('media.findMissing', {}, again);
  // A video that plays from YouTube has no file on purpose. It gets one from its own menu.
  const videos = useVideos();
  const missing = (found?.missing ?? []).filter((m) => !videos.some((v) => v.item === m.item));
  const work = async (what: () => Promise<unknown>) => {
    setBusy(true);
    await what();
    setBusy(false);
    setAgain((n) => n + 1);
  };
  const folder = () =>
    work(async () => {
      const from = await pickFolder();
      if (!from) return;
      type Reply = { relinked: unknown[]; needsReview: unknown[]; remaining: unknown[] };
      const reply = await perform<Reply>('media.autoRelink', { folder: from });
      if (!reply) return;
      const left = reply.remaining.length + reply.needsReview.length;
      notify(
        `${reply.relinked.length} found${left ? `, ${left} still missing. Choose those one by one.` : ''}`,
        left > 0
      );
    });
  const one = (item: number) =>
    work(async () => {
      const [path] = await pickFiles(mediaExtensions);
      if (path) await perform('media.relink', { item, path });
    });
  return (
    <Sheet title="Missing files" close={close}>
      <Typography variant="body2" color="text.secondary">
        {found
          ? missing.length
            ? 'These files are not where they were. Choose a folder and Cutline looks for all of them in it, or choose a file for each.'
            : 'Every file is where it should be.'
          : 'Looking…'}
      </Typography>
      {missing.map((m) => (
        <Stack key={m.item} direction="row" alignItems="center" spacing={1}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography translate="no" variant="body2" noWrap>
              {m.name}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap title={m.path}>
              {m.path}
            </Typography>
          </Box>
          <Button size="small" disabled={busy} onClick={() => void one(m.item)}>
            Choose file
          </Button>
        </Stack>
      ))}
      {!!missing.length && (
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button
            color="inherit"
            disabled={busy}
            onClick={() => void work(() => perform('media.offlineAll'))}
          >
            Leave them missing
          </Button>
          <Button variant="contained" disabled={busy} onClick={() => void folder()}>
            {busy ? 'Looking…' : 'Look in a folder'}
          </Button>
        </Stack>
      )}
    </Sheet>
  );
}

/** Wait for a job of the engine. It says that it began even when it fails later. */
async function finished(id: number, tell: (share: number) => void) {
  for (;;) {
    const job = (await query<Job[]>('jobs.list')).find((j) => j.id === id);
    if (!job) throw new Error('Copying was interrupted.');
    if (job.result?.error) throw new Error(job.result.error);
    if (job.finished) return;
    tell(job.progress ?? 0);
    await new Promise((next) => setTimeout(next, 300));
  }
}
type Job = {
  id: number;
  finished?: boolean;
  progress?: number;
  result?: { error?: string } | null;
};
type Plan = { files: unknown[]; excluded: number; originalBytes: number; resultBytes: number };
const KINDS: [string, string][] = [
  ['prores_lt', 'ProRes LT'],
  ['prores_hq', 'ProRes HQ'],
  ['h264', 'H.264'],
];
export function CollectWindow({ close }: { close: () => void }) {
  const [destination, setDestination] = useState('');
  const [mode, setMode] = useState('collect');
  const [preset, setPreset] = useState('prores_lt');
  const [handles, setHandles] = useState('30');
  const [used, setUsed] = useState(true);
  const [proxies, setProxies] = useState(false);
  const [plan, setPlan] = useState<Plan>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(0);
  const input = {
    destination,
    mode,
    excludeUnused: used,
    includeProxies: proxies,
    ...(mode === 'consolidate' && { preset, handles: Number(handles) || 0 }),
  };
  const key = JSON.stringify(input);
  useEffect(() => {
    let open = true;
    setPlan(undefined);
    setProblem('');
    if (!destination) return undefined;
    query<Plan>('file.projectManager', { ...JSON.parse(key), dryRun: true })
      .then((next) => open && setPlan(next))
      .catch((e) => open && setProblem(plain(errorText(e))));
    return () => {
      open = false;
    };
  }, [key, destination]);
  const start = async () => {
    setBusy(true);
    try {
      const { job } = await query<{ job: number }>('file.projectManager', input);
      await finished(job, setShare);
      notify('The files are in the folder you chose');
      close();
    } catch (e) {
      setProblem(plain(errorText(e)));
      setBusy(false);
    }
  };
  return (
    <Sheet title="Collect files into a folder" close={close}>
      <Typography variant="body2" color="text.secondary">
        Copies the edit and the files it uses into one folder, for another Mac or for keeping. Your
        originals stay where they are.
      </Typography>
      <Pick
        label="What to copy"
        value={mode}
        choices={[
          ['collect', 'Whole files'],
          ['consolidate', 'Only the parts used, as new files'],
        ]}
        onChange={setMode}
      />
      {mode === 'consolidate' && (
        <Stack direction="row" spacing={1}>
          <Pick label="File type" value={preset} choices={KINDS} onChange={setPreset} />
          <TextField
            size="small"
            type="number"
            label="Spare frames at each end"
            value={handles}
            onChange={(event) => setHandles(event.target.value)}
          />
        </Stack>
      )}
      <FormControlLabel
        label="Leave out files the edit does not use"
        control={<Switch checked={used} onChange={(_, on) => setUsed(on)} />}
      />
      <FormControlLabel
        label="Copy the proxies too"
        control={<Switch checked={proxies} onChange={(_, on) => setProxies(on)} />}
      />
      <Stack direction="row" spacing={1} alignItems="center">
        <Button
          variant="outlined"
          sx={{ flexShrink: 0 }}
          onClick={() => void pickFolder().then((next) => next && setDestination(next))}
        >
          Choose folder
        </Button>
        <Typography variant="caption" noWrap title={destination}>
          {destination || 'No folder chosen'}
        </Typography>
      </Stack>
      {plan && (
        <Typography variant="body2">
          {plan.files.length} files, about {size(plan.resultBytes)}
          {plan.excluded > 0 && `. ${plan.excluded} unused files are left out`}
        </Typography>
      )}
      {problem && (
        <Typography role="alert" variant="body2" color="error">
          {problem}
        </Typography>
      )}
      <Button variant="contained" disabled={!plan || busy} onClick={() => void start()}>
        {busy ? `Copying, ${Math.round(share * 100)}%` : 'Copy'}
      </Button>
    </Sheet>
  );
}

const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
export function VersionsWindow({ close }: { close: () => void }) {
  const file = useEngine().state?.path ?? '';
  const [list, setList] = useState<Version[]>();
  const [chosen, setChosen] = useState<Version>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let open = true;
    versions(file)
      .then((next) => open && setList(next))
      .catch(() => open && setList([]));
    return () => {
      open = false;
    };
  }, [file]);
  const back = async () => {
    setBusy(true);
    try {
      await restoreVersion(file, chosen!.path);
      notify('The older version is open. The one before is in this list too.');
      close();
    } catch (e) {
      notify(plain(errorText(e)), true);
      setBusy(false);
    }
  };
  return (
    <Sheet title="Older versions" close={close}>
      <Typography variant="body2" color="text.secondary">
        {list?.length
          ? 'Going back keeps what you have now as a version of its own. The steps to undo start again.'
          : list
            ? 'None yet. Cutline makes one while you work, as often as the settings say.'
            : 'Looking…'}
      </Typography>
      <Stack role="listbox" aria-label="Versions" sx={{ maxHeight: '45vh', overflow: 'auto' }}>
        {list?.map((v) => (
          <Button
            key={v.path}
            role="option"
            aria-selected={chosen === v}
            color={chosen === v ? 'primary' : 'inherit'}
            onClick={() => setChosen(v)}
            sx={{ justifyContent: 'flex-start' }}
          >
            {when.format(v.time * 1000)}
          </Button>
        ))}
      </Stack>
      <Button variant="contained" disabled={!chosen || busy} onClick={() => void back()}>
        Go back to this version
      </Button>
    </Sheet>
  );
}

export function FontsWindow({ close }: { close: () => void }) {
  type Used = { family?: string; font?: string; name?: string; missing?: boolean; count?: number };
  const used = useQuery<(Used | string)[]>('graphics.fonts.used');
  const files = filesOf((useEngine().project?.root.children ?? []) as BinItem[]);
  return (
    <Sheet title="Fonts in use" close={close}>
      {!used?.length && (
        <Typography variant="body2" color="text.secondary">
          {files.length ? 'No title uses a font yet.' : 'Nothing is in this project yet.'}
        </Typography>
      )}
      {used?.map((f) => {
        const font = typeof f === 'string' ? { family: f } : f;
        const name = font.family ?? font.font ?? font.name ?? '';
        return (
          <Typography
            translate="no"
            key={name}
            variant="body2"
            color={font.missing ? 'error' : 'text.primary'}
          >
            {name}
            {font.missing && ', not on this Mac'}
          </Typography>
        );
      })}
    </Sheet>
  );
}

type Message = { id: number; level: string; message: string; count: number; timeMs: number };
/** What the engine said since the app started, for finding out why something did not work. */
export function EventsWindow({ close }: { close: () => void }) {
  const [again, setAgain] = useState(0);
  const list = useQuery<{ entries: Message[] }>('events.list', {}, again)?.entries ?? [];
  return (
    <Sheet title="Messages" close={close}>
      {!list.length && (
        <Typography variant="body2" color="text.secondary">
          Nothing to report.
        </Typography>
      )}
      <Stack component="ul" sx={{ m: 0, p: 0, maxHeight: '50vh', overflow: 'auto', gap: 1 }}>
        {[...list].reverse().map((m) => (
          <Box component="li" key={m.id} sx={{ listStyle: 'none', userSelect: 'text' }}>
            <Typography
              variant="body2"
              color={m.level === 'error' ? 'error' : m.level === 'warning' ? 'warning.main' : ''}
            >
              {plain(m.message)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {when.format(m.timeMs)}
              {m.count > 1 && `, ${m.count} times`}
            </Typography>
          </Box>
        ))}
      </Stack>
      {!!list.length && (
        <Button
          color="inherit"
          onClick={() => void perform('events.clear').then(() => setAgain((n) => n + 1))}
        >
          Clear
        </Button>
      )}
    </Sheet>
  );
}

/** Offers what was not saved when the app ended unexpectedly. */
export function LostWork() {
  const file = useEngine().state?.path ?? '';
  const [lost, setLost] = useState<Lost>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let open = true;
    setLost(undefined);
    if (file) void lostWork(file).then((found) => open && setLost(found));
    return () => {
      open = false;
    };
  }, [file]);
  if (!lost) return null;
  const close = () => setLost(undefined);
  const recover = async () => {
    setBusy(true);
    try {
      await recoverWork(file, lost);
      notify('Your work is back. The edit as it was saved is among the older versions.');
      close();
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
    setBusy(false);
  };
  return (
    <Sheet title="Bring back unsaved work?" close={close}>
      <Typography variant="body2">
        Cutline ended unexpectedly while this project was open. It still has the work from{' '}
        {when.format(lost.savedUnix * 1000)}, which may be newer than the saved edit.
      </Typography>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button color="inherit" disabled={busy} onClick={close}>
          Not now
        </Button>
        <Button variant="contained" disabled={busy} onClick={() => void recover()}>
          Bring it back
        </Button>
      </Stack>
    </Sheet>
  );
}
