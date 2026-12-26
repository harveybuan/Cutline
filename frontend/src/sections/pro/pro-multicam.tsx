// The cameras of the multicam clip under the playhead, side by side, to cut and switch between.
import type { KeyboardEvent } from 'react';

import { useRef, useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { latest } from './pro-values';
import { Pick, panel } from './pro-params';
import { send, useQuery } from './pro-fields';
import { TICKS, seconds, ticks } from './engine-types';
import {
  run,
  play,
  pause,
  pictureOf,
  useEngine,
  usePlayhead,
  readPlayhead,
  useMonitor,
} from './engine';

type Inspect = {
  clip: number | null;
  source?: number;
  sourceTime?: number;
  audioFollowsVideo?: boolean;
};
type Cell = { camera: number; angle: number; name: string | null; active: boolean };
type Grid = { cells?: Cell[]; cols?: number; page?: number; pages?: number };
type Source = {
  video: { items: { item: number; start: number; end: number; sourceIn: number }[] }[];
};

/** A camera's own picture at this moment. Only one is asked for at a time. */
function Picture({ item, time }: { item: number; time: number }) {
  const [ask] = useState(latest);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    void ask(async () => setUrl((await pictureOf(item, time, 240)).url));
  }, [ask, item, time]);
  if (!url) return null;
  return (
    <Box
      component="img"
      alt=""
      src={url}
      sx={{ position: 'absolute', inset: 0, width: 1, height: 1, objectFit: 'contain' }}
    />
  );
}

function Angles({ inspect, onPick }: { inspect: Inspect; onPick: (camera: number) => void }) {
  const time = inspect.sourceTime ?? 0;
  const grid = useQuery<Grid>('multicam.grid', {}, time);
  const source = useQuery<Source>('sequence.inspect', { item: inspect.source });
  return (
    <>
      <Box
        sx={{
          display: 'grid',
          gap: 0.5,
          gridTemplateColumns: `repeat(${grid?.cols ?? 2}, minmax(0, 1fr))`,
        }}
      >
        {grid?.cells?.map((cell) => {
          const shot = source?.video[cell.angle]?.items.find(
            (i) => i.start <= time && time < i.end
          );
          const name = cell.name || `Camera ${cell.camera}`;
          return (
            <ButtonBase
              key={cell.angle}
              aria-label={`Camera ${cell.camera}: ${name}`}
              aria-pressed={cell.active}
              onClick={() => onPick(cell.camera)}
              sx={{
                position: 'relative',
                aspectRatio: '16 / 9',
                bgcolor: '#000',
                border: 2,
                borderColor: cell.active ? 'primary.main' : 'transparent',
                '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.light' },
              }}
            >
              {shot && (
                <Picture
                  item={shot.item}
                  // Quarter seconds keep the pictures from being asked for on every frame.
                  time={Math.round(seconds(shot.sourceIn + time - shot.start) * 4) / 4}
                />
              )}
              <Typography
                translate="no"
                variant="caption"
                noWrap
                sx={{
                  position: 'absolute',
                  left: 0,
                  bottom: 0,
                  maxWidth: 1,
                  px: 0.5,
                  color: '#fff',
                  bgcolor: 'rgba(0,0,0,0.65)',
                }}
              >
                {cell.camera} · {name}
              </Typography>
            </ButtonBase>
          );
        })}
      </Box>
      {(grid?.pages ?? 1) > 1 && (
        <Stack direction="row" alignItems="center" justifyContent="center" spacing={1}>
          <Button size="small" onClick={() => void run('multicam.prevPage')}>
            Previous cameras
          </Button>
          <Typography variant="caption">
            {(grid?.page ?? 0) + 1} of {grid?.pages}
          </Typography>
          <Button size="small" onClick={() => void run('multicam.nextPage')}>
            Next cameras
          </Button>
        </Stack>
      )}
    </>
  );
}

export function Multicam() {
  const { playing } = useEngine();
  // The edit monitor is not on show here, and with it goes what moves the playhead while playing.
  useMonitor();
  const time = usePlayhead();
  const at = playing ? Math.floor(time * 4) / 4 : time;
  const inspect = useQuery<Inspect>('multicam.inspect', { time: ticks(at) });
  const [mode, setMode] = useState('cut');
  const [recording, setRecording] = useState(false);
  const live = useRef(false);

  const stop = useCallback(async () => {
    if (!live.current) return;
    live.current = false;
    setRecording(false);
    await pause();
    await run('multicam.recordStop', { time: ticks(readPlayhead()) });
  }, []);
  const record = async () => {
    if (!(await run('multicam.recordStart', { time: ticks(readPlayhead()) }))) return;
    live.current = true;
    setRecording(true);
    await play();
  };
  // Playback can stop from elsewhere, and leaving the panel ends the pass too.
  useEffect(() => {
    if (!playing) void stop();
  }, [playing, stop]);
  useEffect(() => () => void stop(), [stop]);

  const pick = (camera: number) => {
    const command = live.current
      ? 'multicam.cut'
      : mode === 'cut'
        ? 'multicam.cutToCamera'
        : 'multicam.switchAngle';
    void run(command, { camera, time: Math.round(readPlayhead() * TICKS) });
  };
  const keys = (e: KeyboardEvent) => {
    if (!/^[1-9]$/.test(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) pick(Number(e.key));
  };

  if (!inspect?.clip && !recording)
    return (
      <Stack spacing={1.5} alignItems="center" sx={{ p: 2, textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          There is no multicam clip under the playhead. Select the camera files in Media, make a
          multicam clip from them, then drag it to the timeline.
        </Typography>
        <Button variant="outlined" size="small" onClick={() => send('clip.createMulticam')}>
          Make a multicam clip
        </Button>
      </Stack>
    );
  return (
    <Stack
      spacing={1}
      tabIndex={0}
      role="group"
      aria-label="Camera angles. Keys 1 to 9 choose a camera."
      onKeyDown={keys}
      sx={{ ...panel, p: 1 }}
    >
      {inspect?.clip && <Angles inspect={inspect} onPick={pick} />}
      <Button
        variant={recording ? 'contained' : 'outlined'}
        color={recording ? 'error' : 'primary'}
        size="small"
        onClick={() => void (recording ? stop() : record())}
      >
        {recording ? 'Stop recording cuts' : 'Record cuts while playing'}
      </Button>
      {!recording && (
        <Pick
          label="What choosing a camera does"
          value={mode}
          options={[
            ['cut', 'Choosing a camera cuts at the playhead'],
            ['switch', 'Choosing a camera changes the whole clip'],
          ]}
          onPick={setMode}
        />
      )}
      <FormControlLabel
        label="Sound follows the picture"
        control={
          <Switch
            size="small"
            checked={!!inspect?.audioFollowsVideo}
            onChange={(_, enabled) => void run('multicam.audioFollowsVideo', { enabled })}
          />
        }
      />
    </Stack>
  );
}
