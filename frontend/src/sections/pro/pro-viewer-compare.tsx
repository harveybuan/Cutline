// A picture kept as the reference, beside the live one or over part of it.
import type { RefObject, KeyboardEvent, PointerEvent } from 'react';

import { useRef, useEffect } from 'react';

import Box from '@mui/material/Box';

import { paint } from './pro-viewer-math';
import { dragBy } from './pro-timeline-pointer';
import { useViewer, useReference } from './pro-viewer';

export function Reference({ clip }: { clip?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useReference();
  const { show, checker } = useViewer();
  useEffect(() => {
    const el = canvas.current;
    if (!el || !image) return;
    Object.assign(el, { width: image.width, height: image.height });
    const data = paint(image.data, image.width, show, checker) as Uint8ClampedArray<ArrayBuffer>;
    el
      .getContext('2d', { alpha: false })
      ?.putImageData(new ImageData(data, image.width, image.height), 0, 0);
  }, [image, show, checker]);
  return (
    <canvas
      ref={canvas}
      aria-label="Reference picture"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        clipPath: clip,
        pointerEvents: 'none',
      }}
    />
  );
}

/**
 * The reference over one side of the live picture, with the line between them to drag. `before` is
 * for a picture that comes from the engine already split.
 */
export function Split({
  across,
  at,
  onMove,
  picture,
  before,
}: {
  before?: boolean;
  /** True for a left and right split. */
  across: boolean;
  /** 0 to 1 from the left or the top. */
  at: number;
  onMove: (next: number) => void;
  picture: RefObject<HTMLDivElement | null>;
}) {
  const rest = `${(1 - at) * 100}%`;
  const move = (next: number) => onMove(Math.min(1, Math.max(0, next)));
  const press = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -0.02, ArrowUp: -0.02, ArrowRight: 0.02, ArrowDown: 0.02 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    move(at + by);
  };
  const drag = (e: PointerEvent) => {
    if (e.button) return;
    dragBy(e, {
      done: () => {},
      move: ({ event }) => {
        const box = picture.current!.getBoundingClientRect();
        move(
          across ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height
        );
      },
    });
  };
  return (
    <>
      {!before && <Reference clip={across ? `inset(0 ${rest} 0 0)` : `inset(0 0 ${rest} 0)`} />}
      <Box
        role="slider"
        tabIndex={0}
        aria-label={
          before ? 'Divider between before and after' : 'Divider between reference and picture'
        }
        aria-valuenow={Math.round(at * 100)}
        aria-orientation={across ? 'horizontal' : 'vertical'}
        onKeyDown={press}
        onPointerDown={drag}
        sx={{
          position: 'absolute',
          zIndex: 1,
          touchAction: 'none',
          cursor: across ? 'col-resize' : 'row-resize',
          display: 'grid',
          placeItems: 'center',
          '&::before': {
            content: '""',
            bgcolor: '#fff',
            width: across ? '2px' : '100%',
            height: across ? '100%' : '2px',
          },
          ...(across ? { top: 0, bottom: 0, width: 11 } : { left: 0, right: 0, height: 11 }),
        }}
        style={across ? { left: `calc(${at * 100}% - 5px)` } : { top: `calc(${at * 100}% - 5px)` }}
      />
    </>
  );
}
