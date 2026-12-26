// What is drawn over a clip: the volume or opacity line from its keyframes and the fade handles
// at its top corners. A drag shows the new place; the command is sent when the button is let go.
import type { Point, Fades } from './pro-timeline-layout';
import type { Segment, ClipDetail, Transition } from './engine-types';
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { mediaAt } from './pro-values';
import { TICKS } from './engine-types';
import { dragBy } from './pro-timeline-pointer';
import { timecode, quantize } from './pro-timeline-math';
import { ask, run, read, group, useEngine } from './engine';
import {
  yOf,
  VOLUME,
  lineOf,
  bounded,
  OPACITY,
  valueAt,
  pointsOf,
  segmentAt,
  fadeFrames,
  fadeLength,
} from './pro-timeline-layout';

const details = new Map<string, Promise<ClipDetail>>();
/** One clip in full, kept until the edit changes so scrolling does not ask again. */
function useDetail(clip: number) {
  const { state } = useEngine();
  const [detail, set] = useState<ClipDetail>();
  const id = `${state?.path}:${state?.revision}:${clip}`;
  useEffect(() => {
    let open = true;
    let found = details.get(id);
    if (!found) {
      found = ask<ClipDetail>('clip', { clip });
      details.set(id, found);
      if (details.size > 300) details.delete(details.keys().next().value as string);
      found.catch(() => details.delete(id));
    }
    found.then((next) => open && set(next)).catch(() => {});
    return () => {
      open = false;
    };
  }, [id, clip]);
  return detail;
}

type Line = {
  clip: Segment;
  kind: 'video' | 'audio';
  width: number;
  height: number;
  frame: number;
  editable: boolean;
  linked: boolean;
};
type Held = { values: Map<number, number>; flat?: number; moved?: { time: number; x: number } };

function LevelLine({ clip, kind, width, height, frame, editable, linked }: Line) {
  const detail = useDetail(clip.clip);
  const [held, setHeld] = useState<Held>();
  const effect = kind === 'audio' ? 'volume' : 'opacity';
  const param = kind === 'audio' ? 'level' : 'opacity';
  const span = kind === 'audio' ? VOLUME : OPACITY;
  const name = kind === 'audio' ? 'Volume' : 'Opacity';
  const unit = kind === 'audio' ? ' dB' : '%';
  const found = detail?.clip.effects.find((e) => e.effect === effect)?.params[param];
  // The edit that follows a drag brings the real line.
  useEffect(() => setHeld(undefined), [detail]);
  if (!detail || !found) return null;

  const timing = { ...detail.clip, reverse: clip.reverse };
  const base = 'Float' in found.value ? found.value.Float : span.max;
  const flat = held?.flat ?? base;
  const points = pointsOf(timing, found.keyframes ?? [], width).map((p) => ({
    ...p,
    value: held?.values.get(p.time) ?? p.value,
    x: held?.moved?.time === p.time ? held.moved.x : p.x,
  }));
  const y = (value: number) => yOf(value, span, height);
  const rate = read().sequence?.settings.frame_rate ?? { num: 30, den: 1 };
  const inside = points.filter((p) => p.x >= -0.5 && p.x <= width + 0.5);
  const target = { clip: clip.clip, effect, param };
  const tidy = (value: number) => Math.round(bounded(value, span) * 10) / 10;

  const setStatic = (value: number) =>
    kind === 'audio'
      ? run('effects.setVolumes', { levels: [{ clip: clip.clip, value }] })
      : run('effects.setParam', { ...target, value });
  const setValues = (values: { time: number; value: number }[]) => {
    if (kind === 'audio')
      return run('effects.setVolumes', {
        levels: values.map((v) => ({ clip: clip.clip, mediaTime: v.time, value: v.value })),
      });
    return group(
      'Change opacity',
      values.map((v) => ({
        command: 'effects.setKeyframe',
        input: { ...target, mediaTime: v.time, value: v.value },
      }))
    );
  };
  const drop = async (sent: Promise<unknown>) => {
    if ((await sent) === undefined) setHeld(undefined);
  };
  /** Where the pointer is, in the line's own pixels. */
  const spot = (e: ReactPointerEvent<SVGElement>) => {
    const box = e.currentTarget.closest('svg')!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  const lineDown = (e: ReactPointerEvent<SVGPolylineElement>) => {
    if (e.button !== 0) return;
    const at = spot(e);
    if (e.altKey) {
      e.stopPropagation();
      e.preventDefault();
      // The engine places a new keyframe by its time on the timeline.
      const time = quantize(clip.start + (at.x / width) * clip.duration, frame);
      void run('effects.setParam', {
        ...target,
        value: valueAt(at.y, span, height),
        time: Math.round(Math.min(clip.start + clip.duration - frame, Math.max(clip.start, time))),
        keyframe: true,
      });
      return;
    }
    const moving = segmentAt(points, at.x);
    const change = (dy: number): Held => {
      const by = valueAt(at.y + dy, span, height) - valueAt(at.y, span, height);
      return moving.length
        ? { values: new Map(moving.map((p) => [p.time, tidy(p.value + by)])) }
        : { values: new Map(), flat: tidy(base + by) };
    };
    dragBy(e, {
      move: ({ dy }) => setHeld(change(dy)),
      cancel: () => setHeld(undefined),
      done: ({ dy, moved }) => {
        // A plain click still picks the clip.
        if (!moved) {
          void run('timeline.select', { clips: [clip.clip], linked });
          return;
        }
        const next = change(dy);
        setHeld(next);
        void drop(
          next.flat !== undefined
            ? setStatic(next.flat)
            : setValues([...next.values].map(([time, value]) => ({ time, value })))
        );
      },
    });
  };

  const remove = (point: Point) =>
    void run('effects.deleteKeyframe', { ...target, mediaTime: point.time });

  const pointDown = (e: ReactPointerEvent<SVGCircleElement>, point: Point) => {
    if (e.button !== 0) return;
    const from = spot(e);
    const place = (dx: number, dy: number) => ({
      to: mediaAt(timing, (point.x + dx) / width, frame * Math.abs(clip.speed)),
      value: valueAt(from.y + dy, span, height),
      x: Math.min(width, Math.max(0, point.x + dx)),
    });
    dragBy(e, {
      move: ({ dx, dy }) => {
        const next = place(dx, dy);
        setHeld({
          values: new Map([[point.time, next.value]]),
          moved: { time: point.time, x: next.x },
        });
      },
      cancel: () => setHeld(undefined),
      done: ({ dx, dy, moved }) => {
        if (!moved) return;
        const next = place(dx, dy);
        void drop(
          run('effects.moveKeyframe', {
            ...target,
            mediaTime: point.time,
            to: next.to,
            value: next.value,
          })
        );
      },
    });
  };

  const pointPress = (e: ReactKeyboardEvent, point: Point) => {
    const step = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (!step && e.key !== 'Delete' && e.key !== 'Backspace') return;
    // The same keys delete clips and move the playhead elsewhere.
    e.preventDefault();
    e.stopPropagation();
    if (!step) remove(point);
    else void setValues([{ time: point.time, value: tidy(point.value + step) }]);
  };

  return (
    <Box
      component="svg"
      width={width}
      height={height}
      sx={{
        position: 'absolute',
        left: 0,
        top: 0,
        overflow: 'visible',
        pointerEvents: 'none',
        color: 'warning.main',
      }}
    >
      <polyline
        points={lineOf(points, flat, width, y)}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        opacity={0.9}
      />
      {editable && (
        <polyline
          aria-label={name + ' line of ' + clip.name}
          points={lineOf(points, flat, width, y)}
          fill="none"
          stroke="transparent"
          strokeWidth={8}
          style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
          onPointerDown={lineDown}
        />
      )}
      {inside.map((point) => (
        <circle
          key={point.time}
          cx={point.x}
          cy={y(point.value)}
          r={4}
          fill="currentColor"
          role="slider"
          tabIndex={editable ? 0 : -1}
          aria-label={`${name} keyframe of ${clip.name} at ${timecode(
            clip.start + (point.x / width) * clip.duration,
            rate
          )}`}
          aria-valuenow={point.value}
          aria-valuemin={span.min}
          aria-valuemax={span.max}
          aria-valuetext={point.value + unit}
          style={{ pointerEvents: editable ? 'auto' : 'none', cursor: 'move' }}
          onPointerDown={(e) => pointDown(e, point)}
          onKeyDown={(e) => pointPress(e, point)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            remove(point);
          }}
        />
      ))}
    </Box>
  );
}

function FadeHandle({
  clip,
  kind,
  edge,
  width,
  scale,
  frame,
  transition,
}: {
  clip: Segment;
  kind: 'video' | 'audio';
  edge: 'in' | 'out';
  width: number;
  scale: number;
  frame: number;
  transition?: Transition;
}) {
  const [held, setHeld] = useState<number>();
  const length = (fadeLength(clip, edge, transition) / TICKS) * scale;
  const shown = Math.min(width - 8, Math.max(0, held ?? length));
  const now = Math.round((transition?.duration ?? 0) / frame);
  const label = `Fade ${edge} of ${clip.name}`;
  useEffect(() => setHeld(undefined), [transition?.duration, transition?.id]);

  const send = async (frames: number) => {
    let sent: unknown;
    if (frames === now || (frames < 1 && !transition)) sent = undefined;
    else if (frames < 1)
      sent = await group('Remove fade', [
        { command: 'timeline.select', input: { transitions: [transition!.id] } },
        { command: 'sequence.removeTransition' },
      ]);
    else if (transition)
      sent = await run('sequence.setTransition', { transition: transition.id, frames });
    else
      sent = await run(
        kind === 'video' ? 'sequence.applyVideoTransition' : 'sequence.applyAudioTransition',
        { clip: clip.clip, edge, frames }
      );
    if (sent === undefined) setHeld(undefined);
  };

  return (
    <Box
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={now}
      aria-valuemin={0}
      aria-valuetext={now + ' frames'}
      title={label}
      onPointerDown={(e: ReactPointerEvent) => {
        if (e.button !== 0) return;
        // Pixels from the clip's edge towards its middle.
        const at = (dx: number) => Math.max(0, length + (edge === 'in' ? dx : -dx));
        dragBy(e, {
          move: ({ dx }) => setHeld(at(dx)),
          cancel: () => setHeld(undefined),
          done: ({ dx, moved }) => {
            if (moved)
              void send(fadeFrames(transition, ((at(dx) - length) / scale) * TICKS, frame));
          },
        });
      }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        void send(Math.max(0, now + step * (edge === 'in' ? 1 : -1)));
      }}
      sx={{
        position: 'absolute',
        top: 0,
        width: 8,
        height: 8,
        zIndex: 3,
        cursor: 'ew-resize',
        bgcolor: 'common.white',
        border: '1px solid #000',
        borderRadius: '50%',
        opacity: transition || held !== undefined ? 0.9 : 0,
        '[data-clip]:hover &, &:focus-visible': { opacity: 1 },
      }}
      style={{ [edge === 'in' ? 'left' : 'right']: shown }}
    />
  );
}

export function ClipLines({ fades, scale, ...line }: Line & { scale: number; fades?: Fades }) {
  return (
    <>
      <LevelLine {...line} />
      {line.editable &&
        (['in', 'out'] as const).map((edge) => (
          <FadeHandle
            key={edge}
            edge={edge}
            clip={line.clip}
            kind={line.kind}
            width={line.width}
            frame={line.frame}
            scale={scale}
            transition={fades?.[edge]}
          />
        ))}
    </>
  );
}
