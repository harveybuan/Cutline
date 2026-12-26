// A second look at the edit: another moment beside the monitor, for matching two shots. It
// follows the playhead or stays where it was left, and shows the picture or its scopes.
import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { Tool } from '../editor/editor-controls';
import { timecode } from './pro-timeline-math';
import { ticks, seconds } from './engine-types';
import { ask, seek, useEngine, usePlayhead } from './engine';

export function ReferenceMonitor() {
  const { state, sequence, playing } = useEngine();
  const playhead = usePlayhead();
  const [follows, setFollows] = useState(false);
  const [own, setOwn] = useState(0);
  const [url, setUrl] = useState<string>();
  const { num, den } = sequence?.settings.frame_rate ?? { num: 30, den: 1 };
  const frame = den / num;
  const last = Math.max(0, (state?.duration ?? 0) - frame);
  const time = Math.min(last, follows ? playhead : own);
  // While the edit plays the machine is busy enough, so the picture catches up afterwards.
  const shown = follows && playing ? undefined : time;
  useEffect(() => {
    if (shown === undefined || !sequence) return undefined;
    let open = true;
    const timer = setTimeout(() => {
      ask<{ url: string }>('still', { seconds: shown })
        .then((picture) => open && setUrl(picture.url))
        .catch(() => open && setUrl(undefined));
    }, 60);
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [shown, state?.revision, sequence]);
  const go = (next: number) => {
    const to = Math.min(last, Math.max(0, next));
    if (follows) void seek(to);
    else setOwn(to);
  };
  if (!sequence)
    return (
      <Typography variant="caption" color="text.secondary" sx={{ p: 2 }}>
        Open a sequence first.
      </Typography>
    );
  return (
    <Stack
      component="section"
      aria-label="Reference monitor"
      spacing={1}
      sx={{ p: 1.5, height: 1, overflow: 'auto' }}
    >
      <Box
        sx={{ bgcolor: 'black', display: 'grid', placeItems: 'center' }}
        style={{ aspectRatio: `${sequence.settings.width} / ${sequence.settings.height}` }}
      >
        {url && (
          <Box
            component="img"
            src={url}
            alt="The edit at the reference time"
            sx={{ width: 1, display: 'block' }}
          />
        )}
      </Box>
      <Slider
        size="small"
        aria-label="Reference time"
        min={0}
        max={Math.max(last, frame)}
        step={frame}
        value={time}
        getAriaValueText={(value) => timecode(ticks(value), sequence.settings.frame_rate)}
        onChange={(_, next) => go(next as number)}
      />
      <Stack direction="row" alignItems="center">
        <Tool
          label="Previous reference frame"
          icon="material-symbols:chevron-left-rounded"
          onClick={() => go(time - frame)}
        />
        <Tool
          label="Next reference frame"
          icon="material-symbols:chevron-right-rounded"
          onClick={() => go(time + frame)}
        />
        <Typography variant="body2" sx={{ flex: 1, fontVariantNumeric: 'tabular-nums' }}>
          {timecode(ticks(time), sequence.settings.frame_rate)}
        </Typography>
      </Stack>
      <FormControlLabel
        label="Follow the playhead"
        control={<Switch size="small" checked={follows} onChange={(_, on) => setFollows(on)} />}
      />
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button size="small" variant="outlined" onClick={() => setOwn(playhead)}>
          Take the playhead’s place
        </Button>
        <Button size="small" variant="outlined" onClick={() => void seek(time)}>
          Go there in the edit
        </Button>
        {(['in', 'out'] as const).map((mark) => (
          <Button
            key={mark}
            size="small"
            disabled={sequence[mark] === null}
            onClick={() => go(seconds(sequence[mark]!))}
          >
            Go to {mark}
          </Button>
        ))}
      </Stack>
    </Stack>
  );
}
