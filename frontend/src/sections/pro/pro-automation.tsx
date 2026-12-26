// Mixer automation: the lane under a track on the timeline, recording while the edit plays, and
// the clip mixer of the clip under the playhead. The engine keeps and records every value.
import type { Track, Sequence } from './engine-types';
import type { PointerEvent as ReactPointerEvent } from 'react';

import { useRef, useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Slider from '@mui/material/Slider';
import Typography from '@mui/material/Typography';

import { db, number } from './pro-values';
import {
  laneY,
  nudged,
  laneLine,
  laneRange,
  laneValue,
  stillValue,
  laneOptions,
} from './pro-timeline-lanes';
import { Tool } from '../editor/editor-controls';
import { dragBy } from './pro-timeline-pointer';
import { Pick } from './pro-params';
import { TICKS, ticks } from './engine-types';
import { LABEL } from './pro-timeline-parts';
import { VOLUME } from './pro-timeline-layout';
import { toPx, toTicks, quantize, timecode } from './pro-timeline-math';
import {
  ask,
  run,
  read,
  query,
  useClip,
  useEngine,
  useEffects,
  usePlayhead,
  readPlayhead,
} from './engine';

export const MODES = ['Off', 'Read', 'Latch', 'Touch', 'Write'];
/** Modes in which moving a control while playing is written down. */
export const writes = (mode: string) => mode === 'Latch' || mode === 'Touch' || mode === 'Write';
export const playheadTime = () => ticks(readPlayhead());

export type LaneStrip = {
  id: number;
  ref: string;
  mode: string;
  volumeDb: number;
  pan: number;
  muted: boolean;
  inserts: { slot: number; effect: string; params: Record<string, unknown> }[];
  sends: { send: number; levelDb: number }[];
  lanes: Record<string, [number, number][]>;
};
/** The strips with their automation, read again after each change, while a lane is open. */
export function useAutomation(open: boolean) {
  const { sequence, playing } = useEngine();
  const [strips, setStrips] = useState<LaneStrip[]>([]);
  useEffect(() => {
    let live = true;
    if (open)
      query<{ strips: LaneStrip[] }>('mixer.inspect')
        .then((reply) => live && setStrips(reply.strips))
        .catch(() => live && setStrips([]));
    return () => {
      live = false;
    };
  }, [open, sequence, playing]);
  return strips;
}

/** Starts a recording pass with playback and ends it when playback stops. Draws nothing. */
export function AutomationPass() {
  const { playing } = useEngine();
  const time = usePlayhead();
  const last = useRef(0);
  // Seeking moves the playhead before it stops, so keep where playback was.
  useEffect(() => {
    if (playing) last.current = time;
  }, [time, playing]);
  useEffect(() => {
    if (!playing) return undefined;
    last.current = readPlayhead();
    const started = (async () => {
      const { strips, clipModes } = await query<{
        strips: { mode: string }[];
        clipModes: { mode: string }[];
      }>('mixer.inspect');
      if (![...strips, ...clipModes].some((s) => writes(s.mode))) return false;
      await ask('run', { command: 'mixer.recordStart', input: { time: ticks(last.current) } });
      return true;
    })().catch(() => false);
    return () => {
      void started.then((on) => {
        if (on) void run('mixer.recordStop', { time: ticks(last.current) });
      });
    };
  }, [playing]);
  return null;
}

export function AutomationHeader({
  track,
  height,
  strips,
  lane,
  onLane,
  onClose,
}: {
  track: Track;
  height: number;
  strips: LaneStrip[];
  lane: string;
  onLane: (lane: string) => void;
  onClose: () => void;
}) {
  const effects = useEffects();
  const strip = strips.find((s) => s.id === track.id);
  const options = laneOptions(strip, effects);
  const offered = options.some(([id]) => id === lane);
  // The lane of a send or effect that was removed gives way to the volume.
  const gone = !!strip && effects.length > 0 && !offered;
  useEffect(() => {
    if (gone) onLane('volume');
  }, [gone, onLane]);
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={0.5}
      sx={{
        position: 'sticky',
        left: 0,
        zIndex: 5,
        flexShrink: 0,
        px: 0.5,
        bgcolor: 'background.paper',
        borderRight: 1,
        borderBottom: 1,
        borderColor: 'divider',
      }}
      style={{ width: LABEL, height }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Pick
          label={'Automation of ' + track.name}
          value={offered ? lane : ''}
          options={options}
          onPick={onLane}
        />
      </Box>
      <Tool
        label={'Close automation of ' + track.name}
        icon="material-symbols:close-rounded"
        size={15}
        onClick={onClose}
      />
    </Stack>
  );
}

export function AutomationLane({
  track,
  strips,
  lane,
  height,
  scale,
  from,
  to,
  frame,
}: {
  track: Track;
  strips: LaneStrip[];
  lane: string;
  height: number;
  scale: number;
  from: number;
  to: number;
  frame: number;
}) {
  const [held, setHeld] = useState<{ was: number; time: number; value: number }>();
  const effects = useEffects();
  const strip = strips.find((s) => s.id === track.id);
  useEffect(() => setHeld(undefined), [strips]);
  if (!strip) return null;

  const points = strip.lanes[lane] ?? [];
  const range = laneRange(lane, strip, effects);
  const label = laneOptions(strip, effects).find(([id]) => id === lane)?.[1] ?? lane;
  const y = (value: number) => laneY(value, range, height);
  const shown = points
    .map(([time, value]) =>
      held?.was === time
        ? { id: time, time: held.time, value: held.value }
        : { id: time, time, value }
    )
    .sort((a, b) => a.time - b.time);
  const line = laneLine(shown, stillValue(lane, strip, effects), range, from, to)
    .map(([time, level]) => `${toPx(time, scale)},${y(level)}`)
    .join(' ');
  const at = { strip: track.id, lane };
  const value = (pixels: number) => laneValue(pixels, range, height);
  const rate = read().sequence?.settings.frame_rate ?? { num: 30, den: 1 };

  const add = (e: ReactPointerEvent<SVGRectElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const box = e.currentTarget.closest('svg')!.getBoundingClientRect();
    void run('mixer.setKeyframe', {
      ...at,
      time: Math.round(quantize(toTicks(e.clientX - box.left, scale), frame)),
      value: value(e.clientY - box.top),
    });
  };
  const move = (was: number, time: number, next: number) =>
    run('mixer.moveKeyframe', { ...at, time: was, newTime: time, value: next });
  const remove = (time: number) => void run('mixer.deleteKeyframe', { ...at, time });

  return (
    <Box
      component="svg"
      aria-label={label + ' automation of ' + track.name}
      sx={{ position: 'absolute', inset: 0, width: 1, height: 1, color: 'success.main' }}
    >
      <rect
        x={0}
        y={0}
        width="100%"
        height={height}
        fill="transparent"
        style={{ cursor: track.locked ? 'default' : 'copy' }}
        onPointerDown={track.locked ? undefined : add}
      />
      <polyline
        points={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        pointerEvents="none"
      />
      {shown
        .filter((p) => p.time >= from && p.time <= to)
        .map((p) => (
          <circle
            key={p.id}
            cx={toPx(p.time, scale)}
            cy={y(p.value)}
            r={4}
            fill="currentColor"
            role="slider"
            tabIndex={0}
            aria-label={`${label} keyframe of ${track.name} at ${timecode(p.time, rate)}`}
            aria-valuenow={p.value}
            aria-valuemin={range.min}
            aria-valuemax={range.max}
            style={{ cursor: 'move' }}
            onPointerDown={(e) => {
              if (e.button !== 0 || track.locked) return;
              const top = e.currentTarget.closest('svg')!.getBoundingClientRect().top;
              const start = e.clientY - top;
              const place = (dx: number, dy: number) => ({
                was: p.id,
                time: Math.round(Math.max(0, quantize(p.id + toTicks(dx, scale), frame))),
                value: value(start + dy),
              });
              dragBy(e, {
                move: ({ dx, dy }) => setHeld(place(dx, dy)),
                cancel: () => setHeld(undefined),
                done: async ({ dx, dy, moved }) => {
                  if (!moved) return;
                  const next = place(dx, dy);
                  if ((await move(p.id, next.time, next.value)) === undefined) setHeld(undefined);
                },
              });
            }}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
              if (!step && e.key !== 'Delete' && e.key !== 'Backspace') return;
              // The same keys delete clips and move the playhead elsewhere.
              e.preventDefault();
              e.stopPropagation();
              if (!step) remove(p.id);
              else void move(p.id, p.id, nudged(p.value, step > 0 ? 1 : -1, range));
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              remove(p.id);
            }}
          />
        ))}
    </Box>
  );
}

/** A fader or knob whose moves are written down while playing in a writing mode. */
export function Control({
  label,
  value,
  min,
  max,
  step,
  unit,
  record,
  onSet,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: 'dB';
  /** How a moving control reaches the recording, when one is running. */
  record?: { touch: (value: number) => void; release: () => void };
  onSet: (value: number) => unknown;
}) {
  const [held, setHeld] = useState<number>();
  useEffect(() => setHeld(undefined), [value]);
  return (
    <Stack direction="row" alignItems="center" spacing={1}>
      <Slider
        size="small"
        aria-label={label}
        getAriaValueText={unit ? db : undefined}
        min={min}
        max={max}
        step={step}
        value={held ?? value}
        onChange={(_, next) => {
          setHeld(next as number);
          record?.touch(next as number);
        }}
        onChangeCommitted={(_, next) => {
          if (record) record.release();
          else void onSet(next as number);
        }}
        sx={{ flex: 1 }}
      />
      <Typography variant="caption" sx={{ width: 52, textAlign: 'right' }}>
        {unit ? db(held ?? value) : Math.round(held ?? value)}
      </Typography>
    </Stack>
  );
}

function ClipControls({
  clip,
  track,
  mode,
  name,
}: {
  clip: number;
  track: number;
  mode: string;
  name: string;
}) {
  const detail = useClip(clip);
  const { playing } = useEngine();
  const ready = detail?.clip.id === clip ? detail : undefined;
  if (!ready) return null;
  const now = (effect: string, param: string) => {
    const index = ready.clip.effects.findIndex((e) => e.effect === effect);
    return number(ready.now[index]?.[param]);
  };
  const record = (lane: 'volume' | 'pan') =>
    playing && writes(mode)
      ? {
          touch: (value: number) =>
            void query('clipMixer.touch', { track, lane, value, time: playheadTime() }),
          release: () => void run('clipMixer.release', { track, lane, time: playheadTime() }),
        }
      : undefined;
  return (
    <>
      <Control
        label={'Clip volume on ' + name}
        value={now('volume', 'level')}
        min={VOLUME.min}
        max={VOLUME.max}
        step={0.1}
        unit="dB"
        record={record('volume')}
        onSet={(value) => run('clipMixer.set', { clip, effect: 'volume', param: 'level', value })}
      />
      <Control
        label={'Clip balance on ' + name}
        value={now('panner', 'balance')}
        min={-100}
        max={100}
        step={1}
        record={record('pan')}
        onSet={(value) => run('clipMixer.set', { clip, effect: 'panner', param: 'balance', value })}
      />
    </>
  );
}

/** The clip mixer of one audio track: the clip under the playhead. */
export function ClipStrip({
  sequence,
  track,
  name,
  mode,
  time,
  onMode,
}: {
  sequence: Sequence;
  track: number;
  name: string;
  mode: string;
  /** Seconds. */
  time: number;
  onMode: () => void;
}) {
  const at = time * TICKS;
  const clip = sequence.audio
    .find((t) => t.id === track)
    ?.items.find((i) => i.start <= at && at < i.start + i.duration);
  const pick = useCallback(
    async (next: string) => {
      // Setting the mode changes nothing in the edit, so nothing else would read it again.
      await query('clipMixer.setMode', { track, mode: next }).catch(() => {});
      onMode();
    },
    [track, onMode]
  );
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        Clip under the playhead
      </Typography>
      <Pick
        label={name + ' clip automation mode'}
        value={mode}
        options={MODES.map((m) => [m, m] as const)}
        onPick={(next) => void pick(next)}
      />
      {clip ? (
        <ClipControls key={clip.clip} clip={clip.clip} track={track} mode={mode} name={name} />
      ) : (
        <Typography variant="caption" color="text.disabled">
          No clip here.
        </Typography>
      )}
    </Box>
  );
}
