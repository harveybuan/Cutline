// Turning a clip into shapes or into one film, and bringing the editable clip back.
import type { Wanted } from './pro-shapes-actions';
import type { Kind, Wishes, Traced } from './pro-shapes-model';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import LinearProgress from '@mui/material/LinearProgress';
import FormControlLabel from '@mui/material/FormControlLabel';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { JobRow } from './pro-follow';
import { Upscale } from './pro-upscale';
import { allItems } from './pro-timeline-math';
import { Pick, useJobs } from './pro-fields';
import { errorText } from '../studio/studio-api';
import { WANTED } from './pro-shapes-actions';
import { Sheet } from '../studio/studio-controls';
import {
  ask,
  plain,
  change,
  notify,
  pickSave,
  jobBegan,
  useEngine,
  takeConsent,
  readPlayhead,
} from './engine';
import {
  KINDS,
  toldOf,
  withKind,
  colorsFor,
  previewOf,
  requestOf,
  startWishes,
} from './pro-shapes-model';

function Shapes({ clip, name, close }: { clip: number; name: string; close: () => void }) {
  const [seconds] = useState(readPlayhead);
  const [wishes, setWishes] = useState<Wishes>(startWishes);
  const [detail, setDetail] = useState(startWishes.detail);
  const [found, setFound] = useState<Traced>();
  const [wrong, setWrong] = useState<string>();
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let open = true;
    setBusy(true);
    ask<Traced>('shapes.trace', { clip, seconds, ...requestOf(wishes) })
      .then((next) => {
        if (!open) return;
        setFound(next);
        setWrong(undefined);
      })
      .catch((e) => {
        if (!open) return;
        setFound(undefined);
        setWrong(plain(errorText(e)));
      })
      .finally(() => open && setBusy(false));
    return () => {
      open = false;
    };
  }, [clip, seconds, wishes]);
  const wish = (more: Partial<Wishes>) => setWishes((old) => ({ ...old, ...more }));
  const make = async () => {
    setBusy(true);
    const done = await change('shapes.make', { clip, seconds, ...requestOf(wishes) });
    setBusy(false);
    if (done) close();
  };
  const save = async () => {
    const path = await pickSave(`${name.replace(/\.[^.]+$/, '') || 'Shapes'}.svg`, ['svg']);
    if (!path) return;
    try {
      const agreed = takeConsent(path);
      await ask('shapes.save', { clip, seconds, ...requestOf(wishes), path, agreed });
      notify('The SVG file is saved.');
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  return (
    <Sheet title="Make shapes" close={close} wide>
      <Box
        sx={{
          height: 320,
          display: 'flex',
          borderRadius: 1,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          // Squares show what is transparent.
          background: 'repeating-conic-gradient(#8a8a8a 0% 25%, #a8a8a8 0% 50%) 0 0 / 20px 20px',
        }}
      >
        {found && (
          <Box
            component="img"
            alt="The shapes"
            src={previewOf(found.svg)}
            sx={{ width: 1, height: 1, objectFit: 'contain' }}
          />
        )}
      </Box>
      <Box sx={{ height: 4, mt: '0 !important' }}>
        {busy && <LinearProgress aria-label="Making shapes" />}
      </Box>
      {wrong ? (
        <Alert severity="warning">{wrong}</Alert>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ minHeight: 40 }}>
          {found ? toldOf(found) : 'Looking at the picture…'}
        </Typography>
      )}
      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        aria-label="What the picture is"
        value={wishes.kind}
        onChange={(_, kind: Kind | null) => kind && setWishes(withKind(wishes, kind))}
      >
        {KINDS.map(([id, label]) => (
          <ToggleButton key={id} value={id}>
            {label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Typography variant="caption" color="text.secondary" sx={{ mt: '8px !important' }}>
        {KINDS.find(([id]) => id === wishes.kind)?.[2]}
      </Typography>
      <Stack direction="row" spacing={3} alignItems="center">
        {wishes.kind !== 'ink' && (
          <Box sx={{ width: 180 }}>
            <Pick
              label="Colours"
              value={String(wishes.colors)}
              onChange={(colors) => wish({ colors: Number(colors) })}
              choices={colorsFor(wishes.kind).map((n): [string, string] => [
                String(n),
                n ? String(n) : 'As many as there are',
              ])}
            />
          </Box>
        )}
        <Box sx={{ flex: 1 }}>
          <Typography variant="caption" id="shapes-detail">
            Detail
          </Typography>
          <Slider
            size="small"
            value={detail}
            aria-labelledby="shapes-detail"
            onChange={(_, value) => setDetail(value as number)}
            onChangeCommitted={(_, value) => wish({ detail: value as number })}
          />
        </Box>
        {wishes.kind !== 'ink' && (
          <FormControlLabel
            label="Without the background"
            control={
              <Switch checked={wishes.alone} onChange={(e) => wish({ alone: e.target.checked })} />
            }
          />
        )}
      </Stack>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button color="inherit" onClick={close}>
          Cancel
        </Button>
        <Button variant="outlined" disabled={busy || !found} onClick={() => void save()}>
          Save as SVG…
        </Button>
        <Button variant="contained" disabled={busy || !found} onClick={() => void make()}>
          Make shapes
        </Button>
      </Stack>
    </Sheet>
  );
}

const SIZES: [string, string][] = [
  ['1', 'As large as the edit'],
  ['2', 'Twice as large, for zooming in later'],
  ['0.5', 'Half, to save room'],
];
function Film({ clip, name, close }: { clip: number; name: string; close: () => void }) {
  const [size, setSize] = useState('1');
  const [busy, setBusy] = useState(false);
  const { jobs, watch } = useJobs();
  const running = jobs.filter((job) => !job.finished && job.label.startsWith('Rasterize'));
  const start = async () => {
    setBusy(true);
    try {
      await ask('raster.start', { clip, size: Number(size) });
      jobBegan();
      watch();
      notify('You can go on editing. The clip is replaced when its film is ready.');
      close();
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
    setBusy(false);
  };
  return (
    <Sheet title="Rasterize" close={close}>
      <Typography variant="body2">
        “{name}” becomes one film with its effects, movement and transparency in it. It looks the
        same and plays smoothly. Bring the editable version back at any time in the clip’s menu.
      </Typography>
      <Pick label="Size" value={size} choices={SIZES} onChange={setSize} />
      <Typography variant="caption" color="text.secondary">
        The film is a ProRes 4444 file beside your edit, and can take some hundred megabytes for
        each ten seconds.
      </Typography>
      {running.map((job) => (
        <JobRow key={job.id} job={job} />
      ))}
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button color="inherit" onClick={close}>
          Cancel
        </Button>
        <Button variant="contained" disabled={busy} onClick={() => void start()}>
          Rasterize
        </Button>
      </Stack>
    </Sheet>
  );
}

function Changed({ clip, close }: { clip: number; close: () => void }) {
  return (
    <Sheet title="Bring back original" close={close}>
      <Typography variant="body2">
        This clip was changed since. The editable version comes back without these changes.
      </Typography>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button color="inherit" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => {
            close();
            void change('clip.restore', { clip, anyway: true });
          }}
        >
          Bring it back
        </Button>
      </Stack>
    </Sheet>
  );
}

/** The windows for the chosen clip. */
export function ClipInto() {
  const { sequence } = useEngine();
  const [open, setOpen] = useState<{ what: Wanted; clip: number; name: string }>();
  const close = () => setOpen(undefined);
  useEffect(() => {
    const begin = async (event: Event) => {
      const what = (event as CustomEvent<Wanted>).detail;
      const chosen = new Set(sequence?.selection);
      const seen = sequence?.video.flatMap((track) => track.items) ?? [];
      const item = seen.find((i) => chosen.has(i.clip));
      if (!item) {
        const heard = sequence && allItems(sequence).some((i) => chosen.has(i.clip));
        notify(heard ? 'This clip has no picture.' : 'Choose a clip first.', true);
        return;
      }
      const { clip, name } = item;
      if (what !== 'back') setOpen({ what, clip, name });
      else {
        const done = await change<{ changed?: boolean }>('clip.restore', { clip });
        if (done?.changed) setOpen({ what, clip, name });
      }
    };
    window.addEventListener(WANTED, begin);
    return () => window.removeEventListener(WANTED, begin);
  }, [sequence]);
  if (!open) return null;
  const { clip, name } = open;
  if (open.what === 'shapes') return <Shapes clip={clip} name={name} close={close} />;
  if (open.what === 'film') return <Film clip={clip} name={name} close={close} />;
  if (open.what === 'larger') return <Upscale clip={clip} name={name} close={close} />;
  return <Changed clip={clip} close={close} />;
}
