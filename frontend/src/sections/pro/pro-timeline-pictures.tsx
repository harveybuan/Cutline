// The pictures along a video clip. Only those in view are asked for, once the view is still.
import type { Segment } from './engine-types';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { isOther, useCover, useStamp } from './pro-covers';
import { read, pictureOf } from './engine';
import { thumbTiles, pictureQueue } from './pro-timeline-thumbs';

export const pictures = pictureQueue({ most: 2, keep: 400, still: 250 });

function Picture({
  item,
  at,
  left,
  width,
  height,
}: {
  item: number;
  at: number;
  left: number;
  width: number;
  height: number;
}) {
  const size = height > 100 ? 320 : 160;
  const stamp = useStamp(item);
  const name = [read().state?.path ?? '', item, at.toFixed(3), size, stamp].join(':');
  // The picture before stays until the new one is here, so zooming does not blink.
  const [url, set] = useState(() => pictures.get(name));
  const before = useRef(stamp);
  useEffect(() => {
    if (stamp === undefined) return undefined;
    if (isOther(before.current, stamp)) set(undefined);
    before.current = stamp;
    const known = pictures.get(name);
    if (known !== undefined) {
      set(known);
      return undefined;
    }
    return pictures.load(name, () => pictureOf(item, at, size).then((p) => p.url), set);
  }, [name, item, at, size, stamp]);
  if (!url) return null;
  return (
    <Box
      component="img"
      src={url}
      alt=""
      draggable={false}
      sx={{ position: 'absolute', bottom: 0, objectFit: 'cover', pointerEvents: 'none' }}
      style={{ left, width, height }}
    />
  );
}

/** A video that still plays from YouTube has one picture, its cover. */
export function Cover({ item, height }: { item: number; height: number }) {
  const cover = useCover(item);
  if (!cover) return null;
  return (
    <Box
      sx={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        opacity: 0.75,
        pointerEvents: 'none',
        backgroundSize: 'auto 100%',
      }}
      style={{ height, backgroundImage: `url(${cover})` }}
    />
  );
}

export function Pictures({
  clip,
  width,
  from,
  to,
  scale,
  height,
  aspect,
}: {
  clip: Segment;
  /** The whole clip in pixels, and the part of it that is in view. */
  width: number;
  from: number;
  to: number;
  scale: number;
  height: number;
  /** Width over height of the sequence's picture. */
  aspect: number;
}) {
  const tile = Math.max(1, Math.round(height * aspect));
  return thumbTiles(clip, { width, tile, from, to, scale }).map((t) => (
    <Picture
      key={clip.item + ':' + t.index}
      item={clip.item}
      at={t.at}
      left={t.left}
      width={t.width}
      height={height}
    />
  ));
}
