// What lies over the picture to line things up: rulers in sequence pixels, the guides dragged out
// of them, centre grids and safe margins.
import type { Guide } from './pro-viewer-math';
import type { RefObject, PointerEvent, KeyboardEvent } from 'react';

import Box from '@mui/material/Box';

import { dragBy } from './pro-timeline-pointer';
import { gridLines, rulerStep } from './pro-viewer-math';
import { useViewer, setViewer, readViewer } from './pro-viewer';

export const RULER = 18;
type Size = { width: number; height: number };

/**
 * Drag one guide, a new one when `index` is past the last. Letting go outside the picture takes it
 * away, and Escape puts everything back.
 */
function dragGuide(
  e: PointerEvent,
  axis: Guide['axis'],
  index: number,
  picture: HTMLElement,
  size: Size
) {
  const before = readViewer().guides;
  const length = axis === 'x' ? size.width : size.height;
  const place = (event: globalThis.PointerEvent) => {
    const box = picture.getBoundingClientRect();
    const shown = axis === 'x' ? box.width : box.height;
    const from = axis === 'x' ? event.clientX - box.left : event.clientY - box.top;
    return Math.round((from / shown) * length);
  };
  const put = (at?: number) => {
    const next = [...before];
    if (at === undefined) next.splice(index, 1);
    else next[index] = { axis, at };
    setViewer({ guides: next });
  };
  dragBy(e, {
    move: ({ event }) => put(place(event)),
    done: ({ event, moved }) => {
      if (!moved) return;
      const at = place(event);
      put(at >= 0 && at <= length ? at : undefined);
    },
    cancel: () => setViewer({ guides: before }),
  });
}

export function Marks({
  size,
  zoom,
  picture,
}: {
  /** The sequence, in its pixels. */
  size: Size;
  zoom: number;
  picture: RefObject<HTMLDivElement | null>;
}) {
  const { grid, safe, guides, locked, hidden } = useViewer();
  const [width, height] = [size.width * zoom, size.height * zoom];
  const press = (e: KeyboardEvent, index: number) => {
    const guide = guides[index];
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    const remove = e.key === 'Delete' || e.key === 'Backspace';
    if (!by && !remove) return;
    e.preventDefault();
    e.stopPropagation();
    const next = [...guides];
    if (remove) next.splice(index, 1);
    else next[index] = { ...guide, at: guide.at + by! * (e.shiftKey ? 10 : 1) };
    setViewer({ guides: next });
  };
  return (
    <Box
      component="svg"
      width={width}
      height={height}
      sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', userSelect: 'none' }}
    >
      <g stroke="rgba(255,255,255,0.5)" fill="none">
        {gridLines(grid, width, height).map(([x1, y1, x2, y2], i) => (
          <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
        ))}
        {safe &&
          [0.05, 0.1].map((edge) => (
            <rect
              key={edge}
              x={width * edge}
              y={height * edge}
              width={width * (1 - 2 * edge)}
              height={height * (1 - 2 * edge)}
            />
          ))}
      </g>
      {(hidden ? [] : guides).map((guide, i) => {
        const at = guide.at * zoom;
        const across = guide.axis === 'x';
        const line = across
          ? { x1: at, x2: at, y1: 0, y2: height }
          : { x1: 0, x2: width, y1: at, y2: at };
        return (
          <g key={i}>
            <line {...line} stroke="#3ee0e0" />
            {!locked && (
              <line
                {...line}
                stroke="transparent"
                strokeWidth={7}
                role="slider"
                tabIndex={0}
                aria-label={`${across ? 'Vertical' : 'Horizontal'} guide. Arrow keys move it, Delete removes it.`}
                aria-valuenow={guide.at}
                style={{ pointerEvents: 'stroke', cursor: across ? 'col-resize' : 'row-resize' }}
                onPointerDown={(e) => {
                  if (!e.button) dragGuide(e, guide.axis, i, picture.current!, size);
                }}
                onKeyDown={(e) => press(e, i)}
              />
            )}
          </g>
        );
      })}
    </Box>
  );
}

/** The ruler along the top (`x`) or the left (`y`). Dragging out of it makes a guide. */
export function Ruler({
  axis,
  origin,
  length,
  zoom,
  size,
  picture,
}: {
  axis: 'x' | 'y';
  /** Where the sequence's zero is along the ruler, in page pixels. */
  origin: number;
  length: number;
  zoom: number;
  size: Size;
  picture: RefObject<HTMLDivElement | null>;
}) {
  const across = axis === 'x';
  const step = rulerStep(zoom);
  const first = Math.floor(-origin / zoom / step);
  const count = Math.max(0, Math.ceil(length / zoom / step) + 1);
  // The top ruler gives horizontal guides and the left one vertical guides.
  const made = across ? 'y' : 'x';
  const add = () => {
    const middle = Math.round((made === 'x' ? size.width : size.height) / 2);
    setViewer({ guides: [...readViewer().guides, { axis: made, at: middle }] });
  };
  return (
    <Box
      component="svg"
      width={across ? length : RULER}
      height={across ? RULER : length}
      role="button"
      tabIndex={0}
      aria-label={`${across ? 'Top' : 'Left'} ruler. Drag out a guide, or press Enter to add one.`}
      onPointerDown={(e: PointerEvent) => {
        if (!e.button) dragGuide(e, made, readViewer().guides.length, picture.current!, size);
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        add();
      }}
      sx={{
        position: 'absolute',
        top: across ? 0 : RULER,
        left: across ? RULER : 0,
        overflow: 'hidden',
        bgcolor: 'background.paper',
        color: 'text.secondary',
        cursor: across ? 'row-resize' : 'col-resize',
        userSelect: 'none',
        touchAction: 'none',
      }}
    >
      {Array.from({ length: count }, (_, i) => {
        const value = (first + i) * step;
        const at = origin + value * zoom;
        return (
          <g key={value} transform={across ? `translate(${at} 0)` : `translate(0 ${at})`}>
            <line
              stroke="currentColor"
              x1={across ? 0 : 10}
              x2={across ? 0 : RULER}
              y1={across ? 10 : 0}
              y2={across ? RULER : 0}
            />
            <text
              fill="currentColor"
              fontSize={9}
              transform={across ? 'translate(2 9)' : 'translate(9 -2) rotate(-90)'}
            >
              {value}
            </text>
          </g>
        );
      })}
    </Box>
  );
}
