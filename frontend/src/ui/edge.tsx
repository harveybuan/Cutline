// An edge between two areas of the window that can be dragged.
import Box from '@mui/material/Box';

/** How far around the line the pointer still takes hold of it. */
const REACH = 4;

/**
 * Dragging or the arrow keys change a size in pixels, and a double-click or Enter gives it back to
 * the window. `from` reads the size on screen when a move starts. The edge lies in a positioned
 * parent: `at` says where, and the line is drawn in the middle of what can be taken hold of.
 */
export function Edge({
  label,
  side,
  at = 0,
  end,
  grow,
  from,
  set,
  reset,
}: {
  label: string;
  /** The side of the parent the edge is measured from. A `bottom` edge lies across. */
  side: 'left' | 'right' | 'bottom';
  /** CSS length from that side to the border the edge covers. */
  at?: number | string;
  /** CSS length left free at the bottom of an upright edge. */
  end?: number | string;
  /** 1 when moving right or down makes it bigger, -1 when smaller. */
  grow: 1 | -1;
  from: (edge: HTMLElement) => number;
  set: (pixels: number) => void;
  reset: () => void;
}) {
  const across = side === 'bottom';
  const place = typeof at === 'number' ? `${at}px` : at;
  return (
    <Box
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={across ? 'horizontal' : 'vertical'}
      title="Drag to resize. Double-click to reset."
      onPointerDown={(event: React.PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const edge = event.currentTarget;
        const start = from(edge);
        const first = across ? event.clientY : event.clientX;
        edge.setPointerCapture(event.pointerId);
        edge.dataset.held = '';
        const drag = (e: PointerEvent) => {
          const moved = (across ? e.clientY : e.clientX) - first;
          // A click that does not move leaves the size to the window.
          if (moved) set(start + moved * grow);
        };
        const stop = () => {
          delete edge.dataset.held;
          edge.removeEventListener('pointermove', drag);
          edge.removeEventListener('lostpointercapture', stop);
        };
        edge.addEventListener('pointermove', drag);
        edge.addEventListener('lostpointercapture', stop);
      }}
      onDoubleClick={reset}
      onKeyDown={(event: React.KeyboardEvent<HTMLElement>) => {
        const by = across
          ? { ArrowDown: 16, ArrowUp: -16 }[event.key]
          : { ArrowRight: 16, ArrowLeft: -16 }[event.key];
        if (!by && event.key !== 'Enter') return;
        event.preventDefault();
        // The arrows would move the playhead as well.
        event.stopPropagation();
        if (by) set(from(event.currentTarget) + by * grow);
        else reset();
      }}
      sx={{
        position: 'absolute',
        zIndex: 5,
        touchAction: 'none',
        cursor: across ? 'row-resize' : 'col-resize',
        ...(across
          ? { left: 0, right: 0, height: 2 * REACH + 1 }
          : { top: 0, bottom: end ?? 0, width: 2 * REACH + 1 }),
        [side]: `calc(${place} - ${REACH}px)`,
        '&:focus': { outline: 'none' },
        '&::after': {
          content: '""',
          position: 'absolute',
          ...(across
            ? { left: 0, right: 0, top: REACH - 1, height: 3 }
            : { top: 0, bottom: 0, left: REACH - 1, width: 3 }),
        },
        '&:hover::after, &:focus-visible::after, &[data-held]::after': { bgcolor: 'primary.main' },
      }}
    />
  );
}
