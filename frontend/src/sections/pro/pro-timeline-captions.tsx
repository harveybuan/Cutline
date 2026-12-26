// Captions on their lane: move, trim at the edges, copy with Option and cut with the razor.
import type { ToolName } from './pro-timeline-bar';
import type { CaptionTrack } from './pro-timeline-parts';
import type { PointerEvent as ReactPointerEvent } from 'react';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { TICKS } from './engine-types';
import { run, readPlayhead } from './engine';
import { dragBy } from './pro-timeline-pointer';
import { toPx, toTicks, quantize, snapDelta } from './pro-timeline-math';

type Caption = CaptionTrack['captions'][number];
type Held = { ids: number[]; part: 'body' | 'in' | 'out'; delta: number };

/** What a caption drag can stick to: clips, markers, other captions and the playhead. */
export const captionPoints = (tracks: CaptionTrack[], others: number[]) =>
  [
    ...others,
    Math.round(readPlayhead() * TICKS),
    ...tracks.flatMap((t) => t.captions.flatMap((c) => [c.start, c.end])),
  ].sort((a, b) => a - b);

export function CaptionClips({
  track,
  scale,
  from,
  to,
  tool,
  frame,
  selected,
  snapPoints,
}: {
  track: CaptionTrack;
  scale: number;
  from: number;
  to: number;
  tool: ToolName;
  frame: number;
  selected: ReadonlySet<number>;
  /** Asked for when a drag starts. */
  snapPoints: () => number[];
}) {
  const [held, setHeld] = useState<Held>();
  useEffect(() => setHeld(undefined), [track]);

  const down = (e: ReactPointerEvent<HTMLElement>, caption: Caption) => {
    if (e.button !== 0 || tool === 'hand') return;
    e.stopPropagation();
    e.preventDefault();
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
    if (tool === 'razor') {
      if (!track.locked)
        void run('captions.split', {
          caption: caption.id,
          time: Math.round(quantize(caption.start + toTicks(at, scale), frame)),
        });
      return;
    }
    const part =
      ((e.target as HTMLElement).dataset.edge as 'in' | 'out' | undefined) ?? ('body' as const);
    const ids = part === 'body' && selected.has(caption.id) ? [...selected] : [caption.id];
    const select = () =>
      void run('captions.select', {
        captions: e.shiftKey ? [...new Set([...selected, caption.id])] : [caption.id],
      });
    if (track.locked) {
      select();
      return;
    }
    const points = snapPoints().filter((t) => t !== caption.start && t !== caption.end);
    const edges =
      part === 'in'
        ? [caption.start]
        : part === 'out'
          ? [caption.end]
          : [caption.start, caption.end];
    const deltaOf = (dx: number) => {
      const found = snapDelta(toTicks(dx, scale), edges, points, toTicks(8, scale), frame);
      return Math.round(part === 'out' ? found.delta : Math.max(found.delta, -caption.start));
    };
    dragBy(e, {
      move: ({ dx }) => setHeld({ ids, part, delta: deltaOf(dx) }),
      cancel: () => setHeld(undefined),
      done: async ({ dx, moved, event }) => {
        const delta = moved ? deltaOf(dx) : 0;
        if (!delta) {
          setHeld(undefined);
          select();
          return;
        }
        const sent =
          part === 'body'
            ? await run(event.altKey ? 'captions.duplicate' : 'captions.move', {
                captions: ids,
                delta,
              })
            : await run('captions.trim', { caption: caption.id, edge: part, delta });
        if (sent === undefined) setHeld(undefined);
      },
    });
  };

  return (
    <>
      {track.captions
        .filter((c) => c.start < to && c.end > from)
        .map((c) => {
          const drag = held?.ids.includes(c.id) ? held : undefined;
          const start = c.start + (drag && drag.part !== 'out' ? drag.delta : 0);
          const end = c.end + (drag && drag.part !== 'in' ? drag.delta : 0);
          return (
            <Box
              translate="no"
              key={c.id}
              role="button"
              tabIndex={0}
              data-caption={c.id}
              aria-label={'Caption ' + c.text}
              aria-pressed={selected.has(c.id)}
              title={c.text}
              onPointerDown={(e: ReactPointerEvent<HTMLElement>) => down(e, c)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                e.stopPropagation();
                void run('captions.select', { captions: [c.id] });
              }}
              sx={{
                position: 'absolute',
                top: 2,
                bottom: 2,
                px: 0.5,
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                fontSize: 11,
                lineHeight: '20px',
                borderRadius: 0.5,
                border: '1px solid',
                borderColor: selected.has(c.id) ? 'text.primary' : 'warning.main',
                bgcolor: 'background.paper',
                cursor: tool === 'razor' ? 'crosshair' : 'grab',
              }}
              style={{ left: toPx(start, scale), width: toPx(Math.max(frame, end - start), scale) }}
            >
              {c.text}
              {!track.locked &&
                tool !== 'razor' &&
                (['in', 'out'] as const).map((edge) => (
                  <Box
                    key={edge}
                    data-edge={edge}
                    aria-hidden
                    sx={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      [edge === 'in' ? 'left' : 'right']: 0,
                      width: 5,
                      maxWidth: '30%',
                      cursor: 'ew-resize',
                    }}
                  />
                ))}
            </Box>
          );
        })}
    </>
  );
}
