// How loud the source file is over its length, with the marked part and the playhead. Clicking
// goes there; the slider above does the same from the keyboard.
import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { graphOf } from './engine';
import { useStamp } from './pro-covers';
import { ticks } from './engine-types';
import { columnsOf } from './pro-timeline-math';

type Graph = { perSecond: number; peaks: Uint8Array };

export function SoundGraph({
  item,
  from,
  to,
  time,
  marked,
  large,
  onSeek,
}: {
  item: number;
  /** The file's ends in seconds. */
  from: number;
  to: number;
  time: number;
  marked: [number, number];
  large: boolean;
  onSeek: (time: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [graph, setGraph] = useState<{ item: number; data: Graph }>();
  const [size, resize] = useState({ width: 0, height: 0 });
  const data = graph?.item === item ? graph.data : undefined;
  const length = Math.max(to - from, 0.001);
  const stamp = useStamp(item);
  useEffect(() => {
    let open = true;
    // A file without sound has no graph.
    graphOf(item, stamp)
      .then((next) => open && setGraph({ item, data: next }))
      .catch(() => open && setGraph(undefined));
    return () => {
      open = false;
    };
  }, [item, stamp]);
  useEffect(() => {
    if (!canvas.current) return undefined;
    const observer = new ResizeObserver(([{ contentRect }]) =>
      resize({ width: Math.round(contentRect.width), height: Math.round(contentRect.height) })
    );
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [data]);
  useEffect(() => {
    const el = canvas.current;
    const { width, height } = size;
    const context = el?.getContext('2d');
    if (!el || !context || !data || !width) return;
    Object.assign(el, { width, height });
    const columns = columnsOf(
      data,
      { sourceIn: ticks(from), duration: ticks(length), speed: 1, reverse: false },
      0,
      width,
      width / length
    );
    const at = (seconds: number) => ((seconds - from) / length) * width;
    context.fillStyle = 'rgba(91,229,180,0.18)';
    context.fillRect(at(marked[0]), 0, at(marked[1]) - at(marked[0]), height);
    context.fillStyle = '#5BE5B4';
    columns.forEach((level, x) => {
      const tall = Math.max(1, level * height);
      context.fillRect(x, (height - tall) / 2, 1, tall);
    });
    context.fillStyle = '#fff';
    context.fillRect(Math.round(at(time)), 0, 1, height);
  }, [data, size, from, length, time, marked]);
  if (!data?.peaks.length) return null;
  return (
    <Box
      component="canvas"
      ref={canvas}
      role="img"
      aria-label="Sound graph of the source file"
      onPointerDown={(e: React.PointerEvent<HTMLCanvasElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        onSeek(from + ((e.clientX - box.left) / box.width) * length);
      }}
      sx={{ display: 'block', width: 1, height: large ? 1 : 44, minHeight: 0, cursor: 'pointer' }}
    />
  );
}
