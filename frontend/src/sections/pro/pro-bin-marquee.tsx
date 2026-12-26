// Dragging in the project panel: following the pointer, and the frame drawn over files.
import type { PointerEvent as ReactPointerEvent } from 'react';

import { useState } from 'react';

import Box from '@mui/material/Box';

type Point = { x: number; y: number };

/** Follow the pointer until it is let go. Escape gives up. */
export function follow(
  event: ReactPointerEvent<HTMLElement>,
  move: (by: Point) => void,
  done: (by: Point) => void,
  stop: () => void
) {
  const from = { x: event.clientX, y: event.clientY };
  const by = (e: PointerEvent) => ({ x: e.clientX - from.x, y: e.clientY - from.y });
  const onMove = (e: PointerEvent) => move(by(e));
  const end = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
  };
  const onUp = (e: PointerEvent) => {
    end();
    done(by(e));
  };
  const onCancel = () => {
    end();
    stop();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    onCancel();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
}

/**
 * Draw a frame on the empty part of a scrolling box. Places are counted in the box's contents.
 * `drawn` goes inside the box, which must be positioned.
 */
export function useMarquee(taken: (from: Point, to: Point) => void) {
  const [frame, setFrame] = useState<[Point, Point]>();
  const start = (event: ReactPointerEvent<HTMLElement>) => {
    const box = event.currentTarget;
    const edge = box.getBoundingClientRect();
    const from = {
      x: event.clientX - edge.left + box.scrollLeft,
      y: event.clientY - edge.top + box.scrollTop,
    };
    const to = (by: Point) => ({ x: from.x + by.x, y: from.y + by.y });
    // No text is selected on the way, and the box keeps the panel's keys.
    event.preventDefault();
    box.focus();
    follow(
      event,
      (by) => setFrame([from, to(by)]),
      (by) => {
        setFrame(undefined);
        taken(from, to(by));
      },
      () => setFrame(undefined)
    );
  };
  const drawn = frame && (
    <Box
      sx={{
        position: 'absolute',
        border: '1px solid',
        borderColor: 'primary.main',
        pointerEvents: 'none',
      }}
      style={{
        left: Math.min(frame[0].x, frame[1].x),
        top: Math.min(frame[0].y, frame[1].y),
        width: Math.abs(frame[1].x - frame[0].x),
        height: Math.abs(frame[1].y - frame[0].y),
      }}
    />
  );
  return { start, drawn };
}

/** Where the files of a box lie, in the box's contents. */
export function boxesIn(box: HTMLElement) {
  const edge = box.getBoundingClientRect();
  return [...box.querySelectorAll<HTMLElement>('[data-entry]')].map((el) => {
    const at = el.getBoundingClientRect();
    return {
      id: Number(el.dataset.entry),
      left: at.left - edge.left + box.scrollLeft,
      top: at.top - edge.top + box.scrollTop,
      width: at.width,
      height: at.height,
    };
  });
}
