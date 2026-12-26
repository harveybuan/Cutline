// The bars over the ruler: render state, the work area and the In and Out handles.
import type { Sequence } from './engine-types';
import type { PointerEvent as ReactPointerEvent } from 'react';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { TICKS } from './engine-types';
import { run, query, useEngine } from './engine';
import { dragBy } from './pro-timeline-pointer';
import { toPx, frameOf, quantize, timecode } from './pro-timeline-math';

type Range = { start: number; end: number };
type Rendered = Range & { state: 'green' | 'yellow' | 'red' };
const RENDER = { green: 'success.main', yellow: 'warning.main', red: 'error.main' };
const NAMES = { green: 'Rendered', yellow: 'Plays without rendering', red: 'Needs rendering' };

/** The work area, when its bar is on, and the render state, when asked for. */
export function useBars(renderBar: boolean) {
  const { sequence } = useEngine();
  const [work, setWork] = useState<Range>();
  const [render, setRender] = useState<Rendered[]>([]);
  useEffect(() => {
    let open = true;
    // The sequence does not say where the work area is. Resolving an export of it does, and
    // changes nothing. It refuses when the bar is off.
    query<{ range: { start: number; duration: number } }>('export.resolve', { range: 'workArea' })
      .then(({ range }) => {
        if (open) setWork({ start: range.start, end: range.start + range.duration });
      })
      .catch(() => open && setWork(undefined));
    return () => {
      open = false;
    };
  }, [sequence]);
  useEffect(() => {
    let open = true;
    if (!renderBar) setRender([]);
    else
      query<{ segments: Rendered[] }>('sequence.renderBar')
        .then((reply) => open && setRender(reply.segments))
        .catch(() => open && setRender([]));
    return () => {
      open = false;
    };
  }, [sequence, renderBar]);
  return { work, render };
}

/** A handle that is dragged along the ruler and sends its time when let go. */
function Handle({
  label,
  time,
  scale,
  rate,
  top,
  side,
  onSet,
}: {
  label: string;
  time: number;
  scale: number;
  rate: { num: number; den: number };
  top: number;
  /** Which side of its time the handle sits on. */
  side: 'start' | 'end';
  onSet: (time: number) => void;
}) {
  const [held, setHeld] = useState<number>();
  const frame = frameOf(rate);
  const shown = held ?? time;
  useEffect(() => setHeld(undefined), [time]);
  const at = (dx: number) => Math.max(0, quantize(time + (dx / scale) * TICKS, frame));
  return (
    <Box
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={shown / TICKS}
      aria-valuemin={0}
      aria-valuetext={timecode(shown, rate)}
      title={label}
      onPointerDown={(e: ReactPointerEvent) => {
        if (e.button !== 0) return;
        dragBy(e, {
          move: ({ dx }) => setHeld(at(dx)),
          cancel: () => setHeld(undefined),
          done: ({ dx, moved }) => {
            setHeld(undefined);
            if (moved) onSet(Math.round(at(dx)));
          },
        });
      }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        onSet(Math.round(Math.max(0, time + step * frame)));
      }}
      sx={{
        position: 'absolute',
        width: 7,
        height: 10,
        zIndex: 1,
        cursor: 'ew-resize',
        bgcolor: 'primary.main',
        borderRadius: side === 'start' ? '3px 0 0 3px' : '0 3px 3px 0',
      }}
      style={{ top, left: toPx(shown, scale) - (side === 'start' ? 0 : 7) }}
    />
  );
}

export function RulerBars({
  sequence,
  scale,
  work,
  render,
}: {
  sequence: Sequence;
  scale: number;
  work?: Range;
  render: Rendered[];
}) {
  const rate = sequence.settings.frame_rate;
  const frame = frameOf(rate);
  const setWork = (start: number, end: number) =>
    void run('sequence.setWorkArea', {
      start: Math.round(start),
      end: Math.round(end),
    });
  const marked = sequence.in !== null || sequence.out !== null;
  return (
    <>
      {render.map((s) => (
        <Box
          key={s.start}
          role="img"
          aria-label={`${NAMES[s.state]} from ${timecode(s.start, rate)}`}
          sx={{ position: 'absolute', top: 0, height: 3, bgcolor: RENDER[s.state] }}
          style={{ left: toPx(s.start, scale), width: toPx(s.end - s.start, scale) }}
        />
      ))}
      {work && (
        <>
          <Box
            role="img"
            aria-label="Work area"
            sx={{
              position: 'absolute',
              top: 13,
              height: 4,
              bgcolor: 'text.secondary',
              pointerEvents: 'none',
            }}
            style={{ left: toPx(work.start, scale), width: toPx(work.end - work.start, scale) }}
          />
          <Handle
            label="Start of work area"
            scale={scale}
            rate={rate}
            time={work.start}
            top={10}
            side="start"
            onSet={(start) => setWork(Math.min(start, work.end - frame), work.end)}
          />
          <Handle
            label="End of work area"
            scale={scale}
            rate={rate}
            time={work.end}
            top={10}
            side="end"
            onSet={(end) => setWork(work.start, Math.max(end, work.start + frame))}
          />
        </>
      )}
      {marked && (
        <>
          <Handle
            label="In point"
            scale={scale}
            rate={rate}
            time={sequence.in ?? 0}
            top={24}
            side="start"
            onSet={(time) => void run('markers.markIn', { time })}
          />
          <Handle
            label="Out point"
            scale={scale}
            rate={rate}
            // The Out point names the last frame inside the range.
            time={sequence.out === null ? sequence.duration : sequence.out + frame}
            top={24}
            side="end"
            onSet={(end) =>
              void run('markers.markOut', { time: Math.round(Math.max(0, end - frame)) })
            }
          />
        </>
      )}
    </>
  );
}
