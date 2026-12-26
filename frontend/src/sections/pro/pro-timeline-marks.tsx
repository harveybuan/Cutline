// Marks over the clips: the same frames used twice, and cuts where nothing was taken out.
import type { Sequence } from './engine-types';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { toPx } from './pro-timeline-math';
import { query, run } from './engine';

type Duplicate = { clip: number; color: number; ranges: { start: number; end: number }[] };
type Through = { left: number; right: number; time: number; track: number };
export type EditMarks = { duplicates: Map<number, Duplicate>; through: Through[] };
const NONE: EditMarks = { duplicates: new Map(), through: [] };
/** One colour for each group of clips that share frames. */
const SHADES = ['#ffb020', '#4cd0ff', '#ff6fb5', '#9be15d', '#b69cff', '#ff7a5c'];

export function useEditMarks(sequence: Sequence, duplicates: boolean, through: boolean) {
  const [marks, setMarks] = useState(NONE);
  useEffect(() => {
    let open = true;
    const empty = Promise.resolve([]);
    Promise.all([
      duplicates ? query<Duplicate[]>('sequence.duplicateFrames') : empty,
      through ? query<Through[]>('sequence.throughEdits') : empty,
    ])
      .then(
        ([twice, cuts]) =>
          open && setMarks({ duplicates: new Map(twice.map((d) => [d.clip, d])), through: cuts })
      )
      .catch(() => open && setMarks(NONE));
    return () => {
      open = false;
    };
  }, [sequence, duplicates, through]);
  return marks;
}

export function Marks({
  marks,
  track,
  clips,
  scale,
}: {
  marks: EditMarks;
  track: number;
  clips: { clip: number }[];
  scale: number;
}) {
  return (
    <>
      {clips.flatMap(({ clip }) => {
        const found = marks.duplicates.get(clip);
        return (found?.ranges ?? []).map((range) => (
          <Box
            key={clip + ':' + range.start}
            title="These frames are used more than once"
            sx={{ position: 'absolute', bottom: 2, height: 4, pointerEvents: 'none' }}
            style={{
              left: toPx(range.start, scale),
              width: Math.max(2, toPx(range.end - range.start, scale)),
              background: SHADES[found!.color % SHADES.length],
            }}
          />
        ));
      })}
      {marks.through
        .filter((t) => t.track === track)
        .map((t) => (
          <Box
            key={t.left}
            component="button"
            type="button"
            title="Nothing was taken out here. Double-click joins the two parts."
            aria-label="Join the two parts at this cut"
            onPointerDown={(event: React.PointerEvent) => event.stopPropagation()}
            onDoubleClick={() => void run('sequence.joinThroughEdits', { cut: [t.left, t.right] })}
            onKeyDown={(event: React.KeyboardEvent) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              event.stopPropagation();
              void run('sequence.joinThroughEdits', { cut: [t.left, t.right] });
            }}
            sx={{
              position: 'absolute',
              top: 'calc(50% - 8px)',
              width: 14,
              height: 16,
              p: 0,
              border: 0,
              zIndex: 2,
              cursor: 'pointer',
              color: 'common.white',
              bgcolor: 'transparent',
              fontSize: 12,
              lineHeight: '16px',
              textShadow: '0 0 3px #000, 0 0 3px #000',
            }}
            style={{ left: toPx(t.time, scale) - 7 }}
          >
            ⋈
          </Box>
        ))}
    </>
  );
}
