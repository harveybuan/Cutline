// The time ruler under a monitor: the playhead, the marked part, and a bar that zooms and scrolls
// what the ruler shows. In and Out get handles where the marks may be dragged.
import type { View, Edge, Range } from './pro-viewer-range';
import type { PointerEvent, KeyboardEvent as Press } from 'react';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { TICKS } from './engine-types';
import { dragBy } from './pro-timeline-pointer';
import { formatTime } from '../editor/editor-timeline';
import { tickStep, zoomView, followView, adjustRange } from './pro-viewer-range';

const percent = (part: number) => part * 100 + '%';
const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
const modified = (e: Press) => e.metaKey || e.ctrlKey || e.altKey;
type Grip = 'start' | 'end' | 'move';

export type Marks = {
  /** The marked part and what it may cover, in ticks. `end` is after the last frame. */
  range: Range;
  bounds: Range;
  /** Ticks in one frame. */
  frame: number;
  /** Which marks are really set. */
  set: { in: boolean; out: boolean };
  /** Without it the marks are only shown. */
  onCommit?: (range: Range, edge: Edge) => unknown;
  /** What the marks belong to. A drag that outlives it is given up. */
  stamp?: string;
};

export function TimeRuler({
  label,
  from,
  to,
  time,
  fps,
  playing,
  marks,
  onSeek,
  onRelease,
  view,
  onView,
}: {
  label: string;
  /** The ends of the clip or sequence, in seconds. */
  from: number;
  to: number;
  time: number;
  fps: number;
  playing: boolean;
  marks?: Marks;
  onSeek: (time: number) => void;
  onRelease?: () => void;
  view: View;
  onView: (view: View) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [draft, setDraft] = useState<Range>();
  const length = Math.max(to - from, 1 / fps);
  const [a, b] = view;
  const first = from + a * length;
  const span = (b - a) * length;
  const least = 5 / fps / length;
  const place = (at: number) => (at - first) / span;
  const shown = (at: number) => at >= -0.0005 && at <= 1.0005;

  useEffect(() => {
    if (!track.current) return undefined;
    const observer = new ResizeObserver(([{ contentRect }]) => setWidth(contentRect.width));
    observer.observe(track.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!playing) return;
    const next = followView(view, (time - from) / length);
    if (next !== view) onView(next);
    // Only a moving playhead turns the page; scrolling by hand is left alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, playing]);
  // A change underneath gives an unfinished drag up.
  const range = marks?.range;
  const stamp = useRef(marks?.stamp);
  stamp.current = marks?.stamp;
  useEffect(() => setDraft(undefined), [range?.start, range?.end, marks?.stamp]);
  /** One change of the marks. A refused one is not left drawn. */
  const commit = async (next: Range, edge: Edge) => {
    if ((await marks!.onCommit!(next, edge)) === undefined) setDraft(undefined);
  };

  const inside = (at: number) => Math.min(to, Math.max(from, at));
  const at = (clientX: number) => {
    const box = track.current!.getBoundingClientRect();
    return inside(first + ((clientX - box.left) / box.width) * span);
  };
  const scrub = (e: PointerEvent) => {
    if (e.button) return;
    onSeek(at(e.clientX));
    dragBy(e, {
      move: ({ event }) => onSeek(at(event.clientX)),
      done: () => onRelease?.(),
      cancel: () => onRelease?.(),
    });
  };
  const trim = (e: PointerEvent, edge: Edge) => {
    if (e.button || !marks?.onCommit) return;
    const handle = e.currentTarget as HTMLElement;
    const box = track.current!.getBoundingClientRect();
    let next: Range | undefined;
    dragBy(e, {
      move: ({ dx }) => {
        const delta = (dx / box.width) * span * TICKS;
        next = adjustRange(marks.bounds, marks.range, marks.frame, edge, delta);
        setDraft(next);
      },
      done: ({ event, moved }) => {
        // A click in the band goes there, as beside it.
        if (!moved && edge === 'move') {
          onSeek(at(event.clientX));
          onRelease?.();
        } else if (
          next &&
          stamp.current === marks.stamp &&
          (next.start !== marks.range.start || next.end !== marks.range.end)
        )
          void commit(next, edge);
        else setDraft(undefined);
      },
      cancel: () => setDraft(undefined),
    });
    handle.focus();
  };
  const nudge = (e: Press, edge: Edge) => {
    const by = ARROWS[e.code];
    if (!by || !marks?.onCommit || modified(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = by * (e.shiftKey ? 5 : 1) * marks.frame;
    const next = adjustRange(marks.bounds, marks.range, marks.frame, edge, delta);
    if (next) void commit(next, edge);
  };
  const playheadKeys = (e: Press) => {
    const end = e.code === 'Home' ? from : e.code === 'End' ? to : undefined;
    const by = ARROWS[e.code];
    if ((!by && end === undefined) || modified(e)) return;
    e.preventDefault();
    e.stopPropagation();
    onSeek(inside(end ?? time + (by * (e.shiftKey ? 5 : 1)) / fps));
    onRelease?.();
  };
  const zoomKeys = (e: Press, grip: Grip) => {
    const by = ARROWS[e.code];
    const zoom = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1 }[e.code];
    if ((!by && !zoom) || modified(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const step = (b - a) / 10;
    if (by) onView(zoomView(view, grip, by * step, least));
    else
      onView(zoomView(zoomView(view, 'start', zoom! * step, least), 'end', -zoom! * step, least));
  };
  const zoomDrag = (e: PointerEvent, grip: Grip) => {
    if (e.button) return;
    const handle = e.currentTarget as HTMLElement;
    const box = bar.current!.getBoundingClientRect();
    const before = view;
    dragBy(e, {
      move: ({ dx }) => onView(zoomView(before, grip, dx / box.width, least)),
      done: () => {},
      cancel: () => onView(before),
    });
    handle.focus();
  };

  const drawn = draft ?? marks?.range;
  const set = marks && (marks.set.in || marks.set.out || marks.onCommit);
  const left = drawn ? place(drawn.start / TICKS) : 0;
  const right = drawn ? place(drawn.end / TICKS) : 0;
  const low = Math.max(0, left);
  const high = Math.min(1, right);
  const step = tickStep(span, width);
  const count = width ? Math.floor((first + span) / step) - Math.ceil(first / step) + 1 : 0;
  const focus = { '&:focus-visible': { outline: '2px solid #4c9dff' } };
  /** The frame a handle stands for: the out mark is the last frame, not the end of it. */
  const marked = (edge: 'in' | 'out') =>
    (edge === 'in' ? drawn!.start : drawn!.end - marks!.frame) / TICKS;
  const handle = (edge: 'in' | 'out', position: number) =>
    shown(position) && (
      <Box
        role="slider"
        tabIndex={0}
        aria-label={`${label} ${edge} mark. Arrow keys move it.`}
        aria-valuemin={from}
        aria-valuemax={to}
        aria-valuenow={marked(edge)}
        aria-valuetext={formatTime(marked(edge))}
        onPointerDown={(e: PointerEvent) => trim(e, edge)}
        onKeyDown={(e: Press) => nudge(e, edge)}
        sx={{
          position: 'absolute',
          bottom: 0,
          height: 12,
          width: 7,
          ml: edge === 'in' ? '-7px' : 0,
          bgcolor: 'primary.main',
          borderRadius: edge === 'in' ? '3px 0 0 3px' : '0 3px 3px 0',
          cursor: 'ew-resize',
          touchAction: 'none',
          ...focus,
        }}
        style={{ left: percent(position) }}
      />
    );
  return (
    <Box sx={{ px: 2, flexShrink: 0, userSelect: 'none' }}>
      <Box
        ref={track}
        onPointerDown={scrub}
        sx={{
          position: 'relative',
          height: 28,
          cursor: 'pointer',
          color: 'text.secondary',
          touchAction: 'none',
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        {Array.from({ length: Math.max(0, count) }, (_, i) => {
          const value = (Math.ceil(first / step) + i) * step;
          return (
            <Box
              key={value}
              sx={{
                position: 'absolute',
                top: 0,
                height: 12,
                pl: '3px',
                fontSize: 9,
                whiteSpace: 'nowrap',
                borderLeft: '1px solid',
                borderColor: 'divider',
                pointerEvents: 'none',
              }}
              style={{ left: percent(place(value)) }}
            >
              {formatTime(value)}
            </Box>
          );
        })}
        {set && drawn && high > low && (
          <Box
            {...(marks.onCommit && {
              role: 'slider',
              tabIndex: 0,
              'aria-label': `${label} marked part. Arrow keys move both marks.`,
              'aria-valuemin': from,
              'aria-valuemax': to,
              'aria-valuenow': marked('in'),
              'aria-valuetext': `${formatTime(marked('in'))} to ${formatTime(marked('out'))}`,
              onPointerDown: (e: PointerEvent) => trim(e, 'move'),
              onKeyDown: (e: Press) => nudge(e, 'move'),
            })}
            sx={{
              position: 'absolute',
              bottom: 0,
              height: 12,
              bgcolor: 'rgba(255,255,255,0.18)',
              cursor: marks.onCommit ? 'grab' : 'inherit',
              touchAction: 'none',
              ...focus,
            }}
            style={{ left: percent(low), width: percent(high - low) }}
          />
        )}
        {marks?.onCommit && drawn && (
          <>
            {handle('in', left)}
            {handle('out', right)}
          </>
        )}
        {shown(place(time)) && (
          <Box
            role="slider"
            tabIndex={0}
            aria-label={`${label} playhead`}
            aria-valuemin={from}
            aria-valuemax={to}
            aria-valuenow={time}
            aria-valuetext={formatTime(time)}
            onKeyDown={playheadKeys}
            sx={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              width: 9,
              ml: '-4px',
              cursor: 'ew-resize',
              '&::after': {
                content: '""',
                position: 'absolute',
                left: 4,
                top: 0,
                bottom: 0,
                width: '1px',
                bgcolor: 'text.primary',
              },
              ...focus,
            }}
            style={{ left: percent(place(time)) }}
          />
        )}
      </Box>
      <Box
        ref={bar}
        onPointerDown={(e: PointerEvent) => {
          // Beside the thumb: bring its middle there.
          const box = e.currentTarget.getBoundingClientRect();
          const where = (e.clientX - box.left) / box.width;
          onView(zoomView(view, 'move', where - (a + b) / 2, least));
        }}
        sx={{ position: 'relative', height: 8, mt: 0.5, bgcolor: 'action.hover', borderRadius: 1 }}
      >
        <Box
          role="slider"
          tabIndex={0}
          aria-label={`${label} ruler view. Arrow keys scroll, plus and minus zoom.`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(a * 100)}
          aria-valuetext={`${formatTime(first)} to ${formatTime(first + span)}`}
          onPointerDown={(e: PointerEvent) => zoomDrag(e, 'move')}
          onKeyDown={(e: Press) => zoomKeys(e, 'move')}
          sx={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            minWidth: 16,
            bgcolor: 'action.selected',
            borderRadius: 1,
            cursor: 'grab',
            touchAction: 'none',
            ...focus,
          }}
          style={{ left: percent(a), width: percent(b - a) }}
        />
        {(['start', 'end'] as const).map((grip) => (
          <Box
            key={grip}
            role="slider"
            tabIndex={0}
            aria-label={`${label} ruler zoom, ${grip}. Arrow keys change it.`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((grip === 'start' ? a : b) * 100)}
            onPointerDown={(e: PointerEvent) => zoomDrag(e, grip)}
            onKeyDown={(e: Press) => zoomKeys(e, grip)}
            sx={{
              position: 'absolute',
              top: 0,
              width: 8,
              height: 8,
              ml: grip === 'start' ? 0 : '-8px',
              borderRadius: '50%',
              bgcolor: 'text.secondary',
              cursor: 'ew-resize',
              touchAction: 'none',
              ...focus,
            }}
            style={{ left: percent(grip === 'start' ? a : b) }}
          />
        ))}
      </Box>
    </Box>
  );
}
