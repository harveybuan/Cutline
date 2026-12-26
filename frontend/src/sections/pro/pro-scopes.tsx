// Waveform, parade, vectorscope and histogram of the frame at the playhead.
import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { latest } from './pro-values';
import { Hint, panel } from './pro-params';
import { query, useEngine, usePlayhead } from './engine';

type Level = { min: number; max: number; mean: number } | null;
type Levels = { lo: number; hi: number; traces: Record<string, Level[]> };
type Reading = {
  waveform: Levels;
  parade: Levels;
  histogram: { r: number[]; g: number[]; b: number[] };
  vectorscopeYuv: { peaks: { cb: number; cr: number; share: number }[] };
};

const W = 512;
const H = 256;
const inks: Record<string, string> = { R: '#ff5a3c', G: '#2bc266', B: '#4d8dff' };

function levels(c: CanvasRenderingContext2D, data: Levels, apart: boolean) {
  const names = Object.keys(data.traces).sort((a, b) => 'RGB'.indexOf(a) - 'RGB'.indexOf(b));
  const y = (v: number) => H - ((v - data.lo) / (data.hi - data.lo || 1)) * H;
  c.globalCompositeOperation = 'lighter';
  names.forEach((name, n) => {
    const columns = data.traces[name];
    const width = (apart ? W / names.length : W) / columns.length;
    const left = apart ? (n * W) / names.length : 0;
    c.fillStyle = inks[name] ?? '#cfd8e0';
    columns.forEach((level, i) => {
      if (!level) return;
      const x = left + i * width;
      c.globalAlpha = 0.35;
      c.fillRect(x, y(level.max), width, Math.max(1, y(level.min) - y(level.max)));
      c.globalAlpha = 0.9;
      c.fillRect(x, y(level.mean) - 1, width, 2);
    });
  });
}

function histogram(c: CanvasRenderingContext2D, data: Reading['histogram']) {
  const sets = [data.r, data.g, data.b];
  const top = Math.sqrt(Math.max(1, ...sets.flat()));
  c.globalCompositeOperation = 'lighter';
  sets.forEach((bins, n) => {
    c.fillStyle = Object.values(inks)[n];
    c.globalAlpha = 0.6;
    const width = W / bins.length;
    // A square root keeps small counts visible beside large ones.
    bins.forEach((count, i) => {
      const height = (Math.sqrt(count) / top) * H;
      c.fillRect(i * width, H - height, width, height);
    });
  });
}

function vectorscope(c: CanvasRenderingContext2D, data: Reading['vectorscopeYuv']) {
  const middle = H / 2;
  const reach = H / 2 - 4;
  const spot = (cb: number, cr: number): [number, number] => [
    middle + (cb / 50) * reach,
    middle - (cr / 50) * reach,
  ];
  c.strokeStyle = '#94a0ad66';
  c.beginPath();
  c.arc(middle, middle, reach, 0, Math.PI * 2);
  c.moveTo(middle - reach, middle);
  c.lineTo(middle + reach, middle);
  c.moveTo(middle, middle - reach);
  c.lineTo(middle, middle + reach);
  c.stroke();
  c.fillStyle = '#94a0ad';
  c.font = '12px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  // Where the colour bars at 75 percent belong (BT.709).
  const targets = {
    R: [1, 0, 0],
    Yl: [1, 1, 0],
    G: [0, 1, 0],
    Cy: [0, 1, 1],
    B: [0, 0, 1],
    Mg: [1, 0, 1],
  };
  for (const [name, [r, g, b]] of Object.entries(targets)) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    c.fillText(name, ...spot(((b - luma) / 1.8556) * 75, ((r - luma) / 1.5748) * 75));
  }
  c.fillStyle = '#5be5b4';
  for (const peak of data.peaks) {
    c.globalAlpha = 0.8;
    c.beginPath();
    c.arc(...spot(peak.cb, peak.cr), 2 + 12 * Math.sqrt(peak.share), 0, Math.PI * 2);
    c.fill();
  }
}

function Scope({
  title,
  width = W,
  data,
  draw,
}: {
  title: string;
  width?: number;
  data: unknown;
  draw: (c: CanvasRenderingContext2D) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    if (!c) return;
    c.save();
    c.clearRect(0, 0, width, H);
    draw(c);
    c.restore();
    // `draw` only reads `data`, so a new reading is the one reason to draw again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, width]);
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {title}
      </Typography>
      <Box
        component="canvas"
        ref={canvas}
        width={width}
        height={H}
        role="img"
        aria-label={title}
        sx={{ display: 'block', width: 1, maxWidth: width, bgcolor: '#000', borderRadius: 1 }}
      />
    </Box>
  );
}

export function Scopes() {
  const { state, sequence, playing } = useEngine();
  const time = usePlayhead();
  const [send] = useState(latest);
  const [reading, setReading] = useState<Reading>();
  const at = playing ? undefined : time;
  useEffect(() => {
    if (at === undefined || !sequence) return;
    void send(async () =>
      setReading(
        await query<Reading>('scopes.read', {
          scopes: ['waveform', 'parade', 'vectorscopeYuv', 'histogram'],
          columns: 256,
          peaks: 64,
        })
      )
    );
    // Edits show as a new revision. The sequence itself is a new object after every read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send, state?.revision, sequence?.id, at]);
  if (!sequence) return <Hint>Open a sequence to see its scopes.</Hint>;
  if (!reading) return <Hint>{playing ? 'Scopes update when playback stops.' : 'Reading…'}</Hint>;
  return (
    <Box sx={panel}>
      <Stack spacing={1.5} sx={{ p: 1.5 }}>
        {playing && (
          <Typography variant="caption" color="text.secondary">
            Paused during playback.
          </Typography>
        )}
        <Scope title="Waveform" data={reading} draw={(c) => levels(c, reading.waveform, false)} />
        <Scope title="RGB parade" data={reading} draw={(c) => levels(c, reading.parade, true)} />
        <Scope
          title="Vectorscope"
          width={H}
          data={reading}
          draw={(c) => vectorscope(c, reading.vectorscopeYuv)}
        />
        <Scope title="Histogram" data={reading} draw={(c) => histogram(c, reading.histogram)} />
      </Stack>
    </Box>
  );
}
