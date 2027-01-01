// Making the picture of a clip larger: choose how, look at a part before and after, and begin.
import type { Look, Way, Wishes } from './pro-upscale-model';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import LinearProgress from '@mui/material/LinearProgress';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { JobRow } from './pro-follow';
import { useJobs } from './pro-fields';
import { errorText } from '../studio/studio-api';
import { Sheet } from '../studio/studio-controls';
import { ask, plain, notify, jobBegan, useEngine, readPlayhead } from './engine';
import {
  WAYS,
  pixels,
  timeText,
  sizeText,
  isUpscale,
  requestOf,
  startWishes,
} from './pro-upscale-model';

const TIMES: [Wishes['times'], string][] = [
  [2, '2 times'],
  [4, '4 times'],
];

/** The part before on the left of the line, and after on its right. */
function Compared({ look }: { look?: Look }) {
  const [split, setSplit] = useState(50);
  const picture = { width: 1, height: 1, position: 'absolute', objectFit: 'contain' } as const;
  return (
    <Box
      sx={{
        overflow: 'hidden',
        borderRadius: 1,
        bgcolor: '#101010',
        position: 'relative',
        // The choices below it stay in sight.
        height: 'clamp(200px, 38vh, 420px)',
      }}
    >
      {look && (
        <>
          <Box component="img" alt="Before" src={look.before.url} sx={picture} />
          <Box
            component="img"
            alt="After"
            src={look.after.url}
            sx={{ ...picture, clipPath: `inset(0 0 0 ${split}%)` }}
          />
          <Box
            sx={{
              top: 0,
              width: 2,
              height: 1,
              ml: '-1px',
              left: `${split}%`,
              position: 'absolute',
              bgcolor: 'common.white',
              boxShadow: '0 0 4px rgba(0, 0, 0, 0.7)',
            }}
          />
          {(['Before', 'After'] as const).map((side) => (
            <Typography
              key={side}
              variant="caption"
              sx={{
                px: 0.75,
                bottom: 8,
                borderRadius: 0.5,
                position: 'absolute',
                color: 'common.white',
                bgcolor: 'rgba(0, 0, 0, 0.6)',
                ...(side === 'Before' ? { left: 8 } : { right: 8 }),
              }}
            >
              {side}
            </Typography>
          ))}
          {/* The whole picture is its handle. */}
          <Slider
            value={split}
            aria-label="Line between before and after"
            onChange={(_, value) => setSplit(value as number)}
            sx={{
              p: 0,
              inset: 0,
              opacity: 0,
              height: 1,
              cursor: 'ew-resize',
              position: 'absolute',
              '&:has(:focus-visible)': { opacity: 1 },
            }}
          />
        </>
      )}
    </Box>
  );
}

/** The whole picture, small. A click shows another part of it. */
function Places({ look, go }: { look: Look; go: (x: number, y: number) => void }) {
  const [x, y, w, h] = look.part;
  if (w > 0.99 && h > 0.99) return null;
  return (
    <Box
      component="button"
      type="button"
      aria-label="Look at another part. Arrow keys move it."
      onClick={(e) => {
        const all = e.currentTarget.getBoundingClientRect();
        // From the keyboard there is no place.
        if (e.detail) go((e.clientX - all.left) / all.width, (e.clientY - all.top) / all.height);
      }}
      onKeyDown={(e) => {
        const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const to = by[e.key as keyof typeof by];
        if (!to) return;
        e.preventDefault();
        const inside = (v: number) => Math.min(Math.max(v, 0), 1);
        go(inside(x + w / 2 + (to[0] * w) / 2), inside(y + h / 2 + (to[1] * h) / 2));
      }}
      sx={{
        p: 0,
        border: 0,
        width: 132,
        flexShrink: 0,
        display: 'block',
        overflow: 'hidden',
        borderRadius: 0.5,
        cursor: 'crosshair',
        position: 'relative',
        alignSelf: 'flex-start',
        aspectRatio: `${look.whole.width} / ${look.whole.height}`,
      }}
    >
      <Box component="img" alt="" src={look.whole.url} sx={{ width: 1, height: 1 }} />
      <Box
        sx={{
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          width: `${w * 100}%`,
          height: `${h * 100}%`,
          position: 'absolute',
          border: '1.5px solid #fff',
          boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.6)',
        }}
      />
    </Box>
  );
}

export function Upscale({ clip, name, close }: { clip: number; name: string; close: () => void }) {
  const [seconds] = useState(readPlayhead);
  const [wishes, setWishes] = useState<Wishes>(startWishes);
  const [strength, setStrength] = useState(startWishes.strength);
  const [look, setLook] = useState<Look>();
  const [wrong, setWrong] = useState<string>();
  const [busy, setBusy] = useState(true);
  const { jobs, watch } = useJobs();
  // An agent may edit while this is open, so the picture is looked at again after each edit.
  const revision = useEngine().state?.revision;
  const running = jobs.filter((job) => !job.finished && isUpscale(job));
  useEffect(() => {
    let open = true;
    setBusy(true);
    const { x, y } = wishes;
    ask<Look>('upscale.look', { clip, seconds, x, y, ...requestOf(wishes) })
      .then((next) => {
        if (!open) return;
        setLook(next);
        setWrong(undefined);
      })
      .catch((e) => open && setWrong(plain(errorText(e))))
      .finally(() => open && setBusy(false));
    return () => {
      open = false;
    };
  }, [clip, seconds, wishes, revision]);
  const wish = (more: Partial<Wishes>) => setWishes((old) => ({ ...old, ...more }));
  const start = async () => {
    setBusy(true);
    try {
      await ask('upscale.start', { clip, item: look?.item, ...requestOf(wishes) });
      jobBegan();
      watch();
      notify('You can go on editing. The clip gets its larger picture when that is ready.');
      close();
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
    setBusy(false);
  };
  return (
    <Sheet
      wide
      title="Upscale"
      close={close}
      actions={
        <>
          <Button color="inherit" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={busy || !!wrong || !look}
            onClick={() => void start()}
          >
            Upscale
          </Button>
        </>
      }
    >
      <Compared look={wrong ? undefined : look} />
      <Box sx={{ height: 4, mt: '0 !important' }}>
        {busy && <LinearProgress aria-label="Looking at the picture" />}
      </Box>
      <Stack direction="row" spacing={2}>
        {look && !wrong && <Places look={look} go={(x, y) => wish({ x, y })} />}
        {wrong ? (
          <Alert severity="warning" sx={{ flex: 1 }}>
            {wrong}
          </Alert>
        ) : (
          <Box sx={{ flex: 1, minHeight: 60 }}>
            {look && (
              <>
                <Typography variant="body2" noWrap translate="no" title={name}>
                  {name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {pixels(look.from)} → {pixels(look.to)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {look.still
                    ? `About ${sizeText(look.bytes)}.`
                    : `About ${timeText(look.seconds)} and ${sizeText(look.bytes)}.`}
                </Typography>
              </>
            )}
          </Box>
        )}
      </Stack>
      <Stack direction="row" spacing={2}>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          aria-label="How it is made larger"
          value={wishes.way}
          onChange={(_, way: Way | null) => way && wish({ way })}
        >
          {WAYS.map(([id, label]) => (
            <ToggleButton key={id} value={id}>
              {label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          aria-label="How much larger"
          value={wishes.times}
          onChange={(_, times: Wishes['times'] | null) => times && wish({ times })}
        >
          {TIMES.map(([times, label]) => (
            <ToggleButton key={times} value={times}>
              {label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ mt: '8px !important' }}>
        {WAYS.find(([id]) => id === wishes.way)?.[2]}
      </Typography>
      <Box>
        <Typography variant="caption" id="upscale-strength">
          Strength
        </Typography>
        <Slider
          size="small"
          value={strength}
          valueLabelDisplay="auto"
          aria-labelledby="upscale-strength"
          onChange={(_, value) => setStrength(value as number)}
          onChangeCommitted={(_, value) => wish({ strength: value as number })}
        />
      </Box>
      <Typography variant="caption" color="text.secondary">
        The clip keeps its place, size, effects and sound, and only gets a sharper picture. That is
        a new file beside your edit. The original is not changed and comes back in the clip’s menu.
      </Typography>
      {running.map((job) => (
        <JobRow key={job.id} job={job} />
      ))}
    </Sheet>
  );
}
