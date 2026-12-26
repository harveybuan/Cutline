// Zooming the lanes: Cmd or pinch with the wheel around the pointer. The zoom keys are actions.
import type { RefObject } from 'react';

import { useRef, useState, useEffect, useLayoutEffect } from 'react';

import { TICKS } from './engine-types';
import { pref } from './pro-prefs';
import { readPlayhead } from './engine';
import { LABEL } from './pro-timeline-parts';
import { scrollFor, wheelScale } from './pro-timeline-layout';

export function useZoom({
  viewport,
  room,
  length,
  rate,
}: {
  viewport: RefObject<HTMLDivElement | null>;
  /** The width of the lanes on screen, in pixels. */
  room: number;
  /** The sequence length in seconds, at least a little. */
  length: number;
  rate: { num: number; den: number };
}) {
  const [zoom, setZoom] = useState<number>();
  const fit = room / (length * 1.05);
  const low = Math.min(fit, room / 14400);
  const high = Math.max(fit, (rate.num / rate.den) * 24);
  const scale = zoom ?? fit;
  /** A time that has to stay at one place of the view once the new scale is drawn. */
  const anchor = useRef<{ time: number; x: number }>(undefined);
  const latest = useRef({ scale, low, high, room });
  latest.current = { scale, low, high, room };

  useLayoutEffect(() => {
    const el = viewport.current;
    if (el && anchor.current)
      el.scrollLeft = scrollFor(anchor.current.time, anchor.current.x, scale);
    anchor.current = undefined;
  }, [scale, viewport]);

  const zoomTo = (next: number, x?: number) => {
    const el = viewport.current;
    const now = latest.current;
    const wanted = Math.min(now.high, Math.max(now.low, next));
    if (wanted === now.scale) {
      // Still write down the choice, so Zoom to fit is left behind.
      setZoom(wanted);
      return;
    }
    if (el && !anchor.current) {
      // Without a pointer, the playhead stays put when it is on screen.
      const head = readPlayhead() * now.scale - el.scrollLeft;
      const at = x ?? (head > 0 && head < now.room ? head : now.room / 2);
      anchor.current = { time: ((el.scrollLeft + at) / now.scale) * TICKS, x: at };
    }
    now.scale = wanted;
    setZoom(wanted);
  };
  const toFit = () => {
    anchor.current = undefined;
    setZoom(undefined);
    if (viewport.current) viewport.current.scrollLeft = 0;
  };
  const actions = useRef({ zoomTo, toFit });
  actions.current = { zoomTo, toFit };

  useEffect(() => {
    const el = viewport.current;
    // React's wheel events cannot stop the page from zooming, so this one is added by hand.
    const wheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) {
        // A mouse has one wheel, and the user says which way it goes.
        const sideways = pref('timeline.mouseScrolling', 'vertical') === 'horizontal';
        if (!sideways || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
        e.preventDefault();
        el!.scrollLeft += e.deltaY;
        return;
      }
      e.preventDefault();
      const now = latest.current;
      const x = Math.max(0, e.clientX - el!.getBoundingClientRect().left - LABEL);
      actions.current.zoomTo(wheelScale(now.scale, e.deltaY, now.low, now.high), x);
    };
    el?.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el?.removeEventListener('wheel', wheel);
    };
  }, [viewport]);

  return { scale, low, high, zoomTo: (next: number) => zoomTo(next), toFit };
}
