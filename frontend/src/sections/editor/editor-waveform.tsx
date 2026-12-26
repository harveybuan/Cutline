// Use source-derived bins and the current trim, never synthetic bars.
import type { Clip, Asset } from '../studio/types';

import { memo, useMemo } from 'react';

import { peaksInClip } from './editor-timeline';

export const Waveform = memo(function Waveform({
  asset,
  clip,
  width,
}: {
  asset: Asset;
  clip: Clip;
  width: number;
}) {
  const columns = Math.min(4096, Math.max(1, Math.floor(width / 2)));
  const { Duration, Offset } = clip;
  const path = useMemo(
    () =>
      peaksInClip(asset, { Duration, Offset }, columns)
        .map((v, x) => {
          const h = Number((Math.min(1, v) * 10).toFixed(2));
          return 'M' + x + ' ' + (10 - h) + 'V' + (10 + h);
        })
        .join(''),
    [asset, Duration, Offset, columns]
  );
  if (!path) return null;
  return (
    <svg
      role="img"
      aria-label="Source audio waveform"
      preserveAspectRatio="none"
      style={{ display: 'block', width: '100%', height: '100%', color: 'inherit' }}
      viewBox={'0 0 ' + columns + ' 20'}
    >
      <path d={path} stroke="currentColor" strokeWidth={0.7} fill="none" />
    </svg>
  );
});
