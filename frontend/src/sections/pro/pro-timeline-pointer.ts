// One way to follow the pointer for the small drags: keyframes, fades, captions and handles.
import type { PointerEvent as ReactPointerEvent } from 'react';

export type Moved = { dx: number; dy: number; moved: boolean; event: PointerEvent };

/** Follows the pointer until it is let go. Escape gives the drag up. */
export function dragBy(
  start: ReactPointerEvent,
  {
    move,
    done,
    cancel,
  }: { move?: (at: Moved) => void; done: (at: Moved) => void; cancel?: () => void }
) {
  // The lanes underneath must not start a drag of their own.
  start.stopPropagation();
  start.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  const { clientX, clientY } = start;
  let moved = false;
  const at = (event: PointerEvent): Moved => {
    const dx = event.clientX - clientX;
    const dy = event.clientY - clientY;
    moved ||= Math.hypot(dx, dy) >= 4;
    return { dx, dy, moved, event };
  };
  const follow = (e: PointerEvent) => {
    const next = at(e);
    if (next.moved) move?.(next);
  };
  const end = () => {
    window.removeEventListener('pointermove', follow);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('keydown', press, true);
  };
  const up = (e: PointerEvent) => {
    end();
    done(at(e));
  };
  const stop = () => {
    end();
    cancel?.();
  };
  const press = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  window.addEventListener('pointermove', follow);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('keydown', press, true);
}
