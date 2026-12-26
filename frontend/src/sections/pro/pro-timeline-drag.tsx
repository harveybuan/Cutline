// Following the pointer over the lanes. A drag only draws a ghost; one command is sent when the
// button is let go, so each gesture is one undo step.
import type { RefObject, PointerEvent as ReactPointerEvent } from 'react';
import type { Segment, Sequence } from './engine-types';
import type { ToolName } from './pro-timeline-bar';
import type { Row, Result, EdgeDrag } from './pro-timeline-math';

import { useRef, useState, useEffect } from 'react';

import { setSlip } from './pro-viewer';
import { pref } from './pro-prefs';
import { run, seek, notify } from './engine';
import { backwardFrom } from './pro-viewer-math';
import { TICKS, seconds } from './engine-types';
import { playheadTicks } from './pro-timeline-clip';
import {
  cutAt,
  inGap,
  rowAt,
  inRect,
  toTicks,
  frameOf,
  quantize,
  timecode,
  allItems,
  razorCall,
  moveResult,
  snapPoints,
  edgeResult,
  rollResult,
  forwardFrom,
  withPartners,
  transitionResult,
  edgeTool,
  toPx,
} from './pro-timeline-math';

export type Draft = Result & {
  box?: { left: number; top: number; width: number; height: number };
  marker?: { id: number; start: number };
};
type Point = {
  /** Pixels from the start of time and from the first row. */
  x: number;
  y: number;
  time: number;
  cmd: boolean;
  alt: boolean;
  shift: boolean;
  clientX: number;
  clientY: number;
};
type Gesture = {
  move: (p: Point) => Draft;
  /** Called on release. `moved` is false for a plain click. */
  done?: (draft: Draft, moved: boolean, p: Point) => void;
  /** Takes effect before the pointer has moved. */
  now?: boolean;
  /** Called however the gesture ends. */
  ended?: () => void;
};

export function useDrag({
  sequence,
  rows,
  scale,
  tool,
  snapping,
  linked,
  viewport,
  lanes,
}: {
  sequence: Sequence;
  rows: Row[];
  scale: number;
  tool: ToolName;
  snapping: boolean;
  linked: boolean;
  viewport: RefObject<HTMLDivElement | null>;
  /** The element whose top left is time zero on the first row. */
  lanes: RefObject<HTMLDivElement | null>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);

  const point = (e: PointerEvent | ReactPointerEvent | MouseEvent): Point => {
    const rect = lanes.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    return {
      x,
      y: e.clientY - rect.top,
      time: Math.max(0, toTicks(x, scale)),
      cmd: e.metaKey || e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
      clientX: e.clientX,
      clientY: e.clientY,
    };
  };

  const begin = (start: Point, gesture: Gesture) => {
    stop.current?.();
    let moved = false;
    let last: Draft = { ghosts: [] };
    const follow = (e: PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 4) return;
      moved = true;
      const view = viewport.current;
      if (view) {
        const rect = view.getBoundingClientRect();
        if (e.clientX > rect.right - 24) view.scrollLeft += 16;
        if (e.clientX < rect.left + 232) view.scrollLeft -= 16;
      }
      last = gesture.move(point(e));
      setDraft(last);
    };
    const end = () => {
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', key, true);
      stop.current = undefined;
      setDraft(undefined);
      gesture.ended?.();
    };
    const up = (e: PointerEvent) => {
      end();
      gesture.done?.(last, moved, point(e));
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    window.addEventListener('pointermove', follow);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', key, true);
    stop.current = end;
    if (gesture.now) {
      last = gesture.move(start);
      setDraft(last);
    }
  };

  const send = (draft: Draft) => {
    if (draft.call) void run(draft.call.command, draft.call.input);
  };
  const frame = frameOf(sequence.settings.frame_rate);
  const snap = (skip: number[]) => ({
    points: snapping ? snapPoints(sequence, playheadTicks(), new Set(skip)) : [],
    reach: toTicks(8, scale),
    frame,
  });
  const select = (clips: number[], more: { add?: boolean; toggle?: boolean } = {}) =>
    void run('timeline.select', { clips, linked, ...more });

  const scrub = (start: Point) => {
    // The playhead itself is not one of the places it can catch at.
    const cuts = snapPoints(sequence, 0, new Set());
    return begin(start, {
      now: true,
      move: (p) => {
        const points = snapping && pref('timeline.snapPlayhead', true) ? cuts : [];
        const near = points.find((t) => Math.abs(t - p.time) <= toTicks(6, scale));
        void seek(seconds(near ?? quantize(p.time, frame)));
        return { ghosts: [] };
      },
    });
  };

  const marker = (start: Point, id: number) => {
    const found = sequence.markers.find((m) => m.id === id);
    if (!found) return;
    const points = snap([]);
    points.points = points.points.filter((t) => t !== found.start);
    begin(start, {
      move: (p) => {
        let time = Math.max(0, found.start + toTicks(p.x - start.x, scale));
        const near = points.points.find((t) => Math.abs(t - time) <= points.reach);
        time = Math.round(near ?? quantize(time, frame));
        return { ghosts: [], marker: { id, start: time } };
      },
      done: (draft, moved) => {
        if (moved && draft.marker)
          void run('markers.edit', { marker: id, time: draft.marker.start });
        else void seek(found.start / TICKS);
      },
    });
  };

  const marquee = (start: Point, row: Row | undefined) =>
    begin(start, {
      move: (p) => ({
        ghosts: [],
        box: {
          left: Math.min(start.x, p.x),
          top: Math.min(start.y, p.y),
          width: Math.abs(p.x - start.x),
          height: Math.abs(p.y - start.y),
        },
      }),
      done: (draft, moved, p) => {
        const box = draft.box;
        if (moved && box) {
          select(
            inRect(
              rows,
              toTicks(box.left, scale),
              toTicks(box.left + box.width, scale),
              box.top,
              box.top + box.height
            ),
            { add: p.shift }
          );
        } else if (row?.track && !row.track.locked && inGap(row.track.items, start.time)) {
          void run('timeline.selectGap', { track: row.track.id, time: Math.floor(start.time) });
        } else if (!p.shift) select([]);
      },
    });

  const pan = (start: Point) => {
    const view = viewport.current;
    if (!view) return;
    const left = view.scrollLeft;
    const top = view.scrollTop;
    begin(start, {
      move: (p) => {
        view.scrollLeft = left - (p.clientX - start.clientX);
        view.scrollTop = top - (p.clientY - start.clientY);
        return { ghosts: [] };
      },
    });
  };

  const moveClips = (start: Point, row: Row, clips: number[], click?: () => void) => {
    const snapped = snap(withPartners(sequence, clips));
    const grabbed = { kind: row.kind as 'video' | 'audio', index: row.index };
    begin(start, {
      move: (p) =>
        moveResult(
          sequence,
          rows,
          { clips, grabbed, linked },
          { delta: toTicks(p.x - start.x, scale), y: p.y, copy: p.alt, insert: p.cmd },
          snapped
        ),
      done: (draft, moved, p) => {
        if (!moved) return click?.();
        // Cmd and Alt count as they are when the button is let go.
        const call = draft.call;
        if (call) void run(call.command, { ...call.input, insert: p.cmd, copy: p.alt });
      },
    });
  };

  // The lanes zoom around the pointer on a pinch, so a click asks the same way.
  const zoom = (start: Point) => {
    viewport.current?.dispatchEvent(
      new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: start.alt ? 60 : -60,
        clientX: start.clientX,
        cancelable: true,
      })
    );
  };

  /** Drag the end of a music clip: the engine rearranges the music to that length. */
  const remix = (start: Point, row: Row, clip: Segment) => {
    const lasting = (p: Point) =>
      Math.round(Math.max(frame, clip.duration + quantize(toTicks(p.x - start.x, scale), frame)));
    begin(start, {
      move: (p) => ({
        ghosts: [
          {
            top: row.top,
            height: row.height,
            start: clip.start,
            duration: lasting(p),
            note: timecode(lasting(p), sequence.settings.frame_rate),
          },
        ],
      }),
      done: (_, moved, p) => {
        if (moved) void run('clip.remix', { clip: clip.clip, duration: lasting(p) });
      },
    });
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    if (el.closest('button')) return;
    // Preventing the default keeps a text field focused, and keys would go on typing into it.
    (document.activeElement as HTMLElement | null)?.blur();
    const start = point(e);
    const markerEl = el.closest<HTMLElement>('[data-marker]');
    if (markerEl) return marker(start, Number(markerEl.dataset.marker));
    if (el.closest('[data-ruler]')) {
      e.preventDefault();
      return scrub(start);
    }
    if (!el.closest('[data-lane]')) return;
    e.preventDefault();
    if (tool === 'hand') return pan(start);
    if (tool === 'zoom') return zoom(start);
    const row = rowAt(rows, start.y);
    const transitionEl = el.closest<HTMLElement>('[data-transition]');
    if (transitionEl && row?.track) {
      const id = Number(transitionEl.dataset.transition);
      const found = row.track.transitions.find((t) => t.id === id);
      if (!found) return;
      const part = (el.dataset.part as 'in' | 'out' | undefined) ?? 'body';
      void run('timeline.select', { transitions: [id] });
      if (row.track.locked) return;
      return begin(start, {
        move: (p) => transitionResult(found, part, row, toTicks(p.x - start.x, scale), frame),
        done: (draft, moved) => moved && send(draft),
      });
    }

    const clipEl = el.closest<HTMLElement>('[data-clip]');
    const items = row?.track?.items ?? [];
    const clip = clipEl && items.find((i) => i.clip === Number(clipEl.dataset.clip));
    if (tool === 'forward' || tool === 'backward') {
      const from = tool === 'forward' ? forwardFrom : backwardFrom;
      const clips = from(sequence, start.time, start.shift ? row?.track?.id : undefined);
      void run('timeline.select', { clips, linked: linked && !start.shift });
      if (clip && row) moveClips(start, row, clips);
      return;
    }
    if (!clip || !row?.track) return marquee(start, row);
    if (row.track.locked) return;
    if (tool === 'remix') {
      if (row.kind === 'audio') return remix(start, row, clip);
      return notify('Remix works on music on an audio track', true);
    }
    if (tool === 'razor') {
      const at = quantize(start.time, frame);
      const near = snap([]).points.find((t) => Math.abs(t - start.time) <= toTicks(8, scale));
      const call = razorCall(Math.round(near ?? at), clip.clip, start.shift);
      return void run(call.command, call.input);
    }

    const edge = el.dataset.edge as 'in' | 'out' | undefined;
    const chosen = sequence.selection.includes(clip.clip);
    if (tool === 'slip' || tool === 'slide' || edge) {
      const at = edge === 'out' ? clip.start + clip.duration : clip.start;
      const free = edge && tool === 'select';
      const drag: EdgeDrag = {
        tool:
          tool === 'slip' || tool === 'slide'
            ? tool
            : tool === 'ripple' || tool === 'roll' || tool === 'rate'
              ? tool
              : free && (start.cmd || pref('trim.selectionToolRollRipple', false))
                ? edgeTool(toPx(start.time - at, scale), !!cutAt(items, clip, edge))
                : 'trim',
        clip,
        edge: edge ?? 'in',
        row,
        linked,
      };
      const cut = drag.tool === 'roll' ? cutAt(items, clip, drag.edge) : undefined;
      // With nothing on the other side of the edge, rolling is a plain trim.
      if (drag.tool === 'roll' && !cut) drag.tool = 'trim';
      const snapped = snap(withPartners(sequence, [clip.clip]));
      const rate = sequence.settings.frame_rate;
      return begin(start, {
        move: (p) => {
          const delta = toTicks(p.x - start.x, scale);
          if (cut) return rollResult(drag, cut, delta, rate, snapped);
          const result = edgeResult(drag, delta, rate, snapped);
          // The monitor shows the frames the clip would now start and end on.
          if (drag.tool === 'slip' && row.kind === 'video')
            setSlip({ clip: clip.clip, delta: Number(result.call?.input.delta ?? 0) });
          return result;
        },
        ended: () => setSlip(),
        done: (draft, moved, p) => {
          if (moved) return send(draft);
          // A click on an edge picks the edit point there, for trimming with the keys.
          const kind = tool === 'ripple' || tool === 'roll' ? tool : 'trim';
          if (edge && (tool === 'select' || tool === kind))
            void run('trim.selectEditPoint', { clip: clip.clip, edge, kind, add: p.shift });
        },
      });
    }

    if (start.shift) return select([clip.clip], { toggle: true });
    if (!chosen) select([clip.clip]);
    // The selection may still name clips that are gone.
    const alive = new Set(allItems(sequence).map((i) => i.clip));
    const clips = chosen ? sequence.selection.filter((c) => alive.has(c)) : [clip.clip];
    moveClips(start, row, clips, chosen ? () => select([clip.clip]) : undefined);
  };

  return { draft, down, point };
}
