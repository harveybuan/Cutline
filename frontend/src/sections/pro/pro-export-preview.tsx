// The sequence with a playhead of its own, to look at and to play, and the marks of the part to
// export. The edit's playhead is put back where it was when this goes away.
import type { Sequence } from './engine-types';
import type { Range } from './pro-export-settings';

import { useRef, useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Typography from '@mui/material/Typography';

import { Action } from '../studio/studio-controls';
import { Pick, useQuery } from './pro-fields';
import { useQueue } from './pro-export-run';
import { timecode } from './pro-timeline-math';
import { ticks, seconds } from './engine-types';
import { rangeProblem } from './pro-export-settings';
import { restAt, boundsOf, playSpan } from './pro-export-play';
import {
  ask,
  play,
  seek,
  pause,
  useEngine,
  useMonitor,
  usePlayhead,
  readPlayhead,
  setPreviewing,
} from './engine';

/** Only the newest wanted place is drawn while one is being drawn. */
function useStill(time: number, sequence: number) {
  const { state } = useEngine();
  const [url, setUrl] = useState<string>();
  const wanted = useRef<number | undefined>(undefined);
  const drawing = useRef(false);
  useEffect(() => {
    wanted.current = time;
    if (drawing.current) return;
    drawing.current = true;
    void (async () => {
      while (wanted.current !== undefined) {
        const next = wanted.current;
        wanted.current = undefined;
        const picture = await ask<{ url: string }>('still', { seconds: next }).catch(
          () => undefined
        );
        setUrl(picture?.url);
      }
      drawing.current = false;
    })();
  }, [time, sequence, state?.revision]);
  return url;
}

/** Plays on the engine's one player, and puts the edit's playhead back in the end. */
function usePlayer(at: number, onRest: (time: number) => void) {
  const { playing } = useEngine();
  const [mine, setMine] = useState(false);
  const running = mine && playing;
  const head = usePlayhead();
  /** Where the edit's playhead stood before the first play. */
  const home = useRef<number>(undefined);

  // It stopped: at the end of the range, or because something else paused it.
  useEffect(() => {
    if (!mine || playing) return;
    setMine(false);
    onRest(readPlayhead());
  }, [mine, playing, onRest]);
  // A YouTube video that plays by itself must not be heard behind this window.
  useEffect(() => {
    setPreviewing(true);
    return () => setPreviewing(false);
  }, []);
  // An export starting pauses.
  const exporting = useQueue().jobs.some((job) => job.status === 'running');
  useEffect(() => {
    if (exporting) void pause();
  }, [exporting]);
  useEffect(
    () => () => {
      if (home.current !== undefined) void seek(home.current);
    },
    []
  );

  const toggle = (from: number, to: number, frame: number) => {
    if (running) return void pause();
    const span = playSpan(at, from, to, frame);
    if (!span) return undefined;
    home.current ??= readPlayhead();
    setMine(true);
    void play(span);
    return undefined;
  };
  const stop = () => {
    if (running) void pause();
  };
  return { running, time: running ? head : at, toggle, stop };
}

export function Preview({
  sequence,
  range,
  onRange,
}: {
  sequence: Sequence;
  range: Range;
  onRange: (range: Range) => void;
}) {
  const rate = sequence.settings.frame_rate;
  const frame = rate.den / rate.num;
  const length = Math.max(frame, seconds(sequence.duration));
  const [time, setTime] = useState(() => Math.min(readPlayhead(), length - frame));
  const still = Math.max(0, Math.min(time, length - frame));
  const url = useStill(still, sequence.id);
  const canvas = useMonitor();
  const limits = useRef<[number, number]>([0, length]);
  const rest = useCallback(
    (where: number) => setTime(restAt(where, ...limits.current, frame)),
    [frame]
  );
  const player = usePlayer(still, rest);
  const at = Math.max(0, Math.min(player.time, length - frame));
  // The sequence does not say where the work area is. Resolving an export of it does, and fails
  // when there is none.
  const area = useQuery<{ range: { start: number; duration: number } }>('export.resolve', {
    range: 'workArea',
  })?.range;
  const clock = (value: number) => timecode(ticks(value), rate);

  const [from, to] = boundsOf(range, {
    in: sequence.in === null ? null : seconds(sequence.in),
    out: sequence.out === null ? null : seconds(sequence.out),
    area: area && [seconds(area.start), seconds(area.start + area.duration)],
    length,
    frame,
  });
  limits.current = [from, Math.min(to, length)];
  const go = (next: number) => {
    player.stop();
    setTime(Math.max(0, Math.min(next, length - frame)));
  };
  const problem = rangeProblem(range);
  const toggle = () => player.toggle(...limits.current, frame);

  return (
    <Stack
      spacing={1}
      role="group"
      aria-label="Preview. Space plays and pauses"
      tabIndex={0}
      onKeyDown={(event) => {
        // Buttons and the list of ranges keep Space for themselves.
        const target = event.target as HTMLElement;
        if (event.key !== ' ' || target.closest('button,[role=button],[role=combobox]')) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && !problem) toggle();
      }}
      sx={{ '&:focus-visible': { outline: '1px solid', outlineColor: 'primary.main' } }}
    >
      <Box
        // WebKit does not move focus here by itself for a click on a picture.
        onClick={(event) => event.currentTarget.parentElement?.focus()}
        sx={{
          aspectRatio: `${sequence.settings.width} / ${sequence.settings.height}`,
          maxHeight: 320,
          bgcolor: 'common.black',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        {url && !player.running && (
          <Box
            component="img"
            src={url}
            alt={`The sequence at ${clock(at)}`}
            sx={{ maxWidth: 1, maxHeight: 1, objectFit: 'contain' }}
          />
        )}
        <Box
          component="canvas"
          ref={canvas}
          role="img"
          aria-label="The sequence, playing"
          sx={{
            maxWidth: 1,
            maxHeight: 1,
            objectFit: 'contain',
            display: player.running ? 'block' : 'none',
          }}
        />
      </Box>
      <Slider
        size="small"
        min={0}
        max={length - frame}
        step={frame}
        value={at}
        onChange={(_, value) => go(value as number)}
        aria-label="Preview position"
        getAriaValueText={clock}
      />
      <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap spacing={0.5}>
        <Action
          icon="material-symbols:chevron-left-rounded"
          label="Back one frame"
          action={() => go(at - frame)}
        />
        <Action
          icon={
            player.running
              ? 'material-symbols:pause-rounded'
              : 'material-symbols:play-arrow-rounded'
          }
          label={player.running ? 'Pause' : 'Play the range'}
          disabled={Boolean(problem)}
          action={toggle}
        />
        <Action
          icon="material-symbols:chevron-right-rounded"
          label="Forward one frame"
          action={() => go(at + frame)}
        />
        <Typography variant="caption" sx={{ mr: 'auto', fontVariantNumeric: 'tabular-nums' }}>
          {clock(at)}
        </Typography>
        <Stack direction="row" spacing={0.5} flexShrink={0}>
          <Button
            size="small"
            onClick={() => onRange({ mode: 'custom', start: at, end: to > at ? to : length })}
          >
            Set in
          </Button>
          <Button
            size="small"
            onClick={() => {
              const end = Math.min(length, at + frame);
              onRange({ mode: 'custom', start: from < end ? from : 0, end });
            }}
          >
            Set out
          </Button>
          <Button size="small" onClick={() => go(from)}>
            Go to in
          </Button>
          <Button size="small" onClick={() => go(to - frame)}>
            Go to out
          </Button>
        </Stack>
      </Stack>
      <Pick
        label="Range"
        value={range.mode}
        choices={[
          ['entire', 'Whole sequence'],
          ['inOut', 'Between the in and out of the timeline'],
          ...(area || range.mode === 'workArea'
            ? [['workArea', 'Work area'] as [string, string]]
            : []),
          ['custom', 'Between the marks set here'],
        ]}
        onChange={(mode) => onRange({ mode: mode as Range['mode'], start: from, end: to })}
      />
      <Typography
        variant="caption"
        color={problem ? 'error' : 'text.secondary'}
        role={problem ? 'alert' : undefined}
      >
        {problem ?? `Exports ${clock(from)} to ${clock(to)}`}
      </Typography>
    </Stack>
  );
}
