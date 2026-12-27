// Write the sequence to a file on this Mac. Nothing is ever uploaded.
import type { BinItem } from './engine-types';
import type { Ctx, Edits, Range, Preset } from './pro-export-settings';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

import { errorText } from '../studio/studio-api';
import { Sheet } from '../studio/studio-controls';
import { Pick, useQuery } from './pro-fields';
import { plain, pause, notify, pickSave, useEngine } from './engine';
import { Preview } from './pro-export-preview';
import { Presets } from './pro-export-presets';
import { Batch, QueueList } from './pro-export-queue-view';
import { Fold, Fields, Folds } from './pro-export-fields';
import { fileOf } from './pro-export-queue';
import { OPEN_EXPORT, takeQueueWish } from './pro-export-actions';
import { change, params, context, rangeProblem } from './pro-export-settings';
import {
  add,
  leave,
  resolve,
  keepLast,
  lastUsed,
  useQueue,
  watching,
  startOnly,
  unclaimed,
  extensionOf,
  addToFolder,
  quickExport,
} from './pro-export-run';

type Format = { id: string; label: string; available: boolean };

export function ExportPanel({
  close,
  onDone,
}: {
  close: () => void;
  /** Gets the finished file. */
  onDone: (path: string) => void;
}) {
  const { state, sequence } = useEngine();
  const { jobs } = useQueue();
  const [again, setAgain] = useState(0);
  const listed = useQuery<{ default: string; presets: Preset[] }>('export.presets.list', {}, again);
  const formats = useQuery<Format[]>('export.formats') ?? [];
  const [last] = useState(lastUsed);
  const [name, setName] = useState(last?.preset ?? '');
  const [edits, setEdits] = useState<Edits>(last?.edits ?? {});
  const [range, setRange] = useState<Range>({
    mode: last && last.range !== 'custom' ? last.range : 'entire',
    start: 0,
    end: 0,
  });
  const [path, setPath] = useState('');
  const [queueOpen, setQueueOpen] = useState(() => takeQueueWish() || jobs.length > 0);
  const [busy, setBusy] = useState(false);
  const queue = useRef<HTMLDivElement>(null);

  const list = listed?.presets ?? [];
  const shown = list.find((p) => p.name === name) ?? list.find((p) => p.name === listed?.default);
  const full = useQuery<Preset>(
    'export.presets.get',
    { name: shown?.name ?? listed?.default ?? '' },
    again
  );
  // The settings of the preset shown, never those of the one before it.
  const preset = full && full.name === shown?.name ? full : undefined;
  const ctx: Ctx | undefined =
    preset && sequence ? context(preset, edits, sequence.settings) : undefined;
  const input = preset && sequence ? params(preset, edits, sequence.settings, range) : undefined;

  const [info, setInfo] = useState<{
    key: string;
    value?: Awaited<ReturnType<typeof resolve>>;
    error?: string;
  }>();
  const key = input ? JSON.stringify([sequence!.id, input, state?.revision]) : '';
  useEffect(() => {
    if (!key) return undefined;
    let open = true;
    const [id, wanted] = JSON.parse(key);
    // Typing changes the settings with every letter, so the engine is asked after a short rest.
    const timer = setTimeout(() => {
      resolve(wanted, id)
        .then((value) => open && setInfo({ key, value }))
        .catch((e) => open && setInfo({ key, error: plain(errorText(e)) }));
    }, 250);
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [key]);
  const resolved = info?.key === key ? info.value : undefined;
  const refused = info?.key === key ? info.error : undefined;
  const extension = resolved && extensionOf(resolved);

  // The preset used last may have been deleted since. Its changes go with it.
  useEffect(() => {
    if (listed && name && !listed.presets.some((p) => p.name === name)) {
      setName('');
      setEdits({});
    }
  }, [listed]); // eslint-disable-line react-hooks/exhaustive-deps

  // A place chosen for one kind of file does not suit another.
  useEffect(() => {
    if (extension) setPath((old) => (old.endsWith(`.${extension}`) ? old : ''));
  }, [extension]);
  useEffect(() => {
    watching.window = true;
    const show = () => {
      takeQueueWish();
      setQueueOpen(true);
      queue.current?.scrollIntoView();
    };
    window.addEventListener(OPEN_EXPORT, show);
    return () => {
      watching.window = false;
      window.removeEventListener(OPEN_EXPORT, show);
    };
  }, []);
  useEffect(() => {
    if (state) leave(state.path ?? '');
  }, [state?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (field: string, value: unknown) =>
    setEdits((old) => change(preset!, old, field, value));
  const remember = () => keepLast({ preset: preset!.name, edits, range: range.mode });
  const ready = !!resolved && !rangeProblem(range) && !busy;

  const choose = async () => {
    const next = await pickSave(`${sequence!.name}.${extension}`, [extension!]);
    if (next) setPath(next);
    return next;
  };
  /** Ask for a place when none is chosen, and add one export of the open sequence. */
  const enqueue = async (now: boolean) => {
    void pause();
    setBusy(true);
    try {
      const chosen = path || (await choose());
      if (!chosen) return;
      const free = await unclaimed(chosen, extension!);
      remember();
      const keys = add(
        [{ name: sequence!.name, path: free, sequence: sequence!.id, settings: input! }],
        now ? onDone : undefined
      );
      if (now) startOnly(keys);
      else notify(`Added ${fileOf(free)} to the queue`);
      // The next export asks again, so nothing is replaced unasked.
      setPath('');
      setQueueOpen(true);
    } catch (e) {
      notify(plain(errorText(e)), true);
    } finally {
      setBusy(false);
    }
  };
  const batch = async (sequences: BinItem[]) => {
    void pause();
    try {
      const settings = params(preset!, edits, sequence!.settings, {
        ...range,
        mode: range.mode === 'inOut' ? 'inOut' : 'entire',
      });
      const list = sequences.map((s) => ({ name: s.name, sequence: s.item, settings }));
      if (!(await addToFolder(list, extension!))) return;
      remember();
      setQueueOpen(true);
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };

  return (
    <Sheet title="Export" close={close} wide>
      {!sequence && <Typography>Open a sequence to export it.</Typography>}
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { md: '1fr 1fr' } }}>
        <Stack spacing={1.5} sx={{ minWidth: 0 }}>
          {sequence && (
            <Preview key={sequence.id} sequence={sequence} range={range} onRange={setRange} />
          )}
          <Box role="status">
            {resolved && (
              <>
                <Typography variant="subtitle2">
                  {/* With a fixed quality the engine cannot tell how large the file gets. */}
                  {['crf', 'cqp'].includes(ctx?.settings.bitrateMode as string)
                    ? 'The size depends on the picture'
                    : `Roughly ${resolved.summary.estimated_size}`}
                </Typography>
                <Typography variant="caption" component="p" color="text.secondary">
                  {resolved.summary.video} · {resolved.summary.audio}
                </Typography>
                {resolved.warnings.map((warning) => (
                  <Typography key={warning} variant="caption" component="p" color="warning.main">
                    {warning}
                  </Typography>
                ))}
              </>
            )}
            {refused && (
              <Typography variant="caption" color="error">
                {refused}
              </Typography>
            )}
          </Box>
        </Stack>
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Presets
            list={list}
            chosen={shown}
            current={() => input ?? {}}
            onChanged={() => setAgain((n) => n + 1)}
            onChoose={(next) => {
              setName(next);
              setEdits({});
              setPath('');
            }}
          />
          {ctx && (
            <>
              <Pick
                label="Format"
                value={(edits.format as string) ?? preset!.format}
                choices={formats
                  .filter((f) => f.available || f.id === preset!.format)
                  .map((f): [string, string] => [f.id, f.label])}
                onChange={(next) =>
                  setEdits((old) => {
                    const rest = { ...old };
                    delete rest.format;
                    return next === preset!.format ? rest : { ...rest, format: next };
                  })
                }
              />
              <Fields group="main" ctx={ctx} onChange={edit} />
              <Folds ctx={ctx} onChange={edit} />
              {Object.keys(edits).length > 0 && (
                <Button size="small" onClick={() => setEdits({})} sx={{ alignSelf: 'flex-start' }}>
                  Back to the preset’s settings
                </Button>
              )}
            </>
          )}
        </Stack>
      </Box>
      <Stack direction="row" spacing={1} alignItems="center">
        <Button
          variant="outlined"
          disabled={!extension}
          onClick={() => void choose()}
          sx={{ flexShrink: 0 }}
        >
          Choose location
        </Button>
        <Typography variant="caption" noWrap title={path} sx={{ minWidth: 0 }}>
          {path || 'You are asked where to save when you export'}
        </Typography>
      </Stack>
      <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
        <Button
          color="inherit"
          disabled={!sequence}
          title="Use the settings of your last export and only ask for the place"
          onClick={() => {
            void pause();
            void quickExport(onDone);
          }}
          sx={{ ml: -1, mr: 'auto' }}
        >
          Quick export
        </Button>
        <Button variant="outlined" disabled={!ready} onClick={() => void enqueue(false)}>
          Add to queue
        </Button>
        <Button variant="contained" disabled={!ready} onClick={() => void enqueue(true)}>
          Export
        </Button>
      </Stack>
      <div ref={queue}>
        <Fold
          title={jobs.length ? `Queue (${jobs.length})` : 'Queue'}
          open={queueOpen}
          onOpen={setQueueOpen}
        >
          <QueueList />
        </Fold>
        <Fold title="Several sequences at once">
          {preset && sequence && extension ? (
            <Batch onExport={batch} />
          ) : (
            <Typography variant="body2">Choose settings that can be exported first.</Typography>
          )}
        </Fold>
      </div>
    </Sheet>
  );
}
