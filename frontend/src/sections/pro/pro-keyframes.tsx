// The keyframes of one setting: the stopwatch buttons and a small lane over the clip's length.
import type { ClipDetail, Keyframe } from './engine-types';
import type { PointerEvent, KeyboardEvent } from 'react';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';

import { Pick } from './pro-params';
import { run, seek } from './engine';
import { Tool } from '../editor/editor-controls';
import { TICKS, seconds } from './engine-types';
import { keyAt, words, mediaAt, nextKey, fraction, previousKey } from './pro-values';

const interpolations = [
  'linear',
  'bezier',
  'autoBezier',
  'continuousBezier',
  'hold',
  'easeIn',
  'easeOut',
] as const;

export type Target = {
  detail: ClipDetail;
  /** Ticks in one frame. */
  frame: number;
  reverse: boolean;
  /** The command input that names the setting: clip, effect index and parameter. */
  input: { clip: number; effect: number; param: string };
};

const spanOf = ({ detail, reverse }: Target) => ({ ...detail.clip, reverse });
const go = (target: Target, time: number) => {
  const { start, duration } = target.detail.clip;
  // Stay on the clip: its very end already belongs to the next one.
  const part = Math.min(fraction(spanOf(target), time), 1 - target.frame / duration);
  void seek(seconds(start + Math.max(0, part) * duration));
};

export function KeyButtons({
  target,
  label,
  keys,
}: {
  target: Target;
  label: string;
  keys?: Keyframe[];
}) {
  const now = target.detail.mediaTime;
  const animated = !!keys?.length;
  const previous = previousKey(keys, now);
  const next = nextKey(keys, now);
  return (
    <Stack direction="row" alignItems="center">
      {animated && (
        <>
          <Tool
            label={'Previous keyframe of ' + label}
            icon="material-symbols:chevron-left-rounded"
            disabled={!previous}
            onClick={() => previous && go(target, previous.time)}
          />
          <Tool
            label={(keyAt(keys, now) ? 'Remove' : 'Add') + ' keyframe for ' + label}
            icon="material-symbols:diamond-outline-rounded"
            active={!!keyAt(keys, now)}
            onClick={() => void run('effects.addKeyframe', target.input)}
          />
          <Tool
            label={'Next keyframe of ' + label}
            icon="material-symbols:chevron-right-rounded"
            disabled={!next}
            onClick={() => next && go(target, next.time)}
          />
        </>
      )}
      <Tool
        label={(animated ? 'Stop animating ' : 'Animate ') + label}
        icon="material-symbols:timer-outline-rounded"
        active={animated}
        onClick={() => void run('effects.toggleAnimation', target.input)}
      />
    </Stack>
  );
}

export function KeyLane({
  target,
  label,
  keys,
}: {
  target: Target;
  label: string;
  keys: Keyframe[];
}) {
  const [picked, setPicked] = useState<number>();
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  const span = spanOf(target);
  const selected = keyAt(keys, picked ?? NaN);
  const move = (from: number, to: number) => {
    if (to === from) return;
    setPicked(to);
    void run('effects.moveKeyframe', { ...target.input, mediaTime: from, to });
  };
  const at = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    return mediaAt(span, (e.clientX - box.left) / box.width, target.frame);
  };
  const remove = (time: number) =>
    void run('effects.deleteKeyframe', { ...target.input, mediaTime: time });
  const press = (e: KeyboardEvent, time: number) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (e.key === 'Delete' || e.key === 'Backspace') remove(time);
    else if (step) {
      const part = fraction(span, time) + (step * target.frame) / target.detail.clip.duration;
      move(time, mediaAt(span, part, target.frame));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const head = fraction(span, target.detail.mediaTime);
  return (
    <Stack spacing={0.5}>
      <Box
        sx={{
          position: 'relative',
          height: 16,
          mx: '6px',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        {head >= 0 && head <= 1 && (
          <Box
            sx={{
              position: 'absolute',
              left: `${head * 100}%`,
              top: 0,
              bottom: 0,
              width: '1px',
              bgcolor: 'primary.main',
            }}
          />
        )}
        {keys.map((key) => {
          const shown = drag?.from === key.time ? drag.to : key.time;
          const part = fraction(span, shown);
          // Keyframes trimmed off the clip stay in the file but have no place here.
          if (part < -0.001 || part > 1.001) return null;
          const time = seconds(target.detail.clip.start + part * target.detail.clip.duration);
          return (
            <Box
              key={key.time}
              component="button"
              type="button"
              aria-label={`${label} keyframe at ${time.toFixed(2)} seconds, ${words(key.interp)}`}
              aria-pressed={picked === key.time}
              onPointerDown={(e: PointerEvent<HTMLElement>) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setPicked(key.time);
                setDrag({ from: key.time, to: key.time });
              }}
              onPointerMove={(e: PointerEvent<HTMLElement>) => {
                if (drag?.from === key.time) setDrag({ from: key.time, to: at(e) });
              }}
              // Sent once on release: passing over another keyframe on the way would replace it.
              onPointerUp={() => {
                if (drag && Math.abs(drag.to - drag.from) > TICKS / 1000) move(drag.from, drag.to);
                setDrag(undefined);
              }}
              onPointerCancel={() => setDrag(undefined)}
              onFocus={() => setPicked(key.time)}
              onDoubleClick={() => go(target, key.time)}
              onKeyDown={(e: KeyboardEvent) => press(e, key.time)}
              sx={{
                position: 'absolute',
                left: `${part * 100}%`,
                top: 3,
                width: 9,
                height: 9,
                ml: '-4.5px',
                p: 0,
                border: 0,
                transform: 'rotate(45deg)',
                cursor: 'ew-resize',
                touchAction: 'none',
                bgcolor: picked === key.time ? 'primary.main' : 'text.secondary',
              }}
            />
          );
        })}
      </Box>
      {selected && (
        <Stack direction="row" alignItems="center" spacing={1}>
          <Pick
            label={label + ' keyframe interpolation'}
            value={selected.interp.charAt(0).toLowerCase() + selected.interp.slice(1)}
            options={interpolations.map((id) => [id, words(id)] as const)}
            onPick={(interpolation) =>
              void run('effects.setInterpolation', {
                ...target.input,
                mediaTime: selected.time,
                interpolation,
              })
            }
          />
          <Tool
            label={'Delete ' + label + ' keyframe'}
            icon="material-symbols:delete-outline-rounded"
            onClick={() => remove(selected.time)}
          />
        </Stack>
      )}
    </Stack>
  );
}
