// The four frames at the ends of a clip while it is slipped: its first and last, and its
// neighbours.
import type { Slip } from './pro-viewer';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

import { latest } from './pro-values';
import { seconds } from './engine-types';
import { query, pictureOf } from './engine';

type Side = { item: number; name: string; mediaTime: number; sourceTimecode: string } | null;
type Preview = Record<'previous' | 'in' | 'out' | 'next', Side>;
const SIDES = [
  ['in', 'First frame'],
  ['out', 'Last frame'],
  ['previous', 'Before the clip'],
  ['next', 'After the clip'],
] as const;

export function SlipFrames({ slip }: { slip: Slip }) {
  // One request at a time; places the pointer has already left are dropped.
  const [send] = useState(latest);
  const [shown, setShown] = useState<{ side: Side; url?: string }[]>([]);
  useEffect(() => {
    void send(async () => {
      const preview = await query<Preview>('timeline.slipPreview', slip);
      setShown(
        await Promise.all(
          SIDES.map(async ([id]) => {
            const side = preview[id];
            const picture =
              side &&
              (await pictureOf(side.item, seconds(side.mediaTime), 320).catch(() => undefined));
            return { side, url: picture?.url };
          })
        )
      );
    });
  }, [send, slip]);
  return (
    <Box
      role="group"
      aria-label="Frames of the clip being slipped"
      sx={{
        position: 'absolute',
        inset: 0,
        zIndex: 3,
        p: 1,
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gridTemplateRows: '1fr 1fr',
        gap: 1,
        bgcolor: 'background.default',
      }}
    >
      {SIDES.map(([id, title], i) => {
        const { side, url } = shown[i] ?? {};
        return (
          <Box
            key={id}
            component="figure"
            sx={{ m: 0, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}
          >
            <Box sx={{ flex: 1, minHeight: 0, bgcolor: 'common.black' }}>
              {url && (
                <Box
                  component="img"
                  src={url}
                  alt={`${title}: ${side?.name}`}
                  sx={{ width: 1, height: 1, objectFit: 'contain' }}
                />
              )}
            </Box>
            <Typography component="figcaption" variant="caption" noWrap>
              {title} {side?.sourceTimecode}
            </Typography>
          </Box>
        );
      })}
    </Box>
  );
}
