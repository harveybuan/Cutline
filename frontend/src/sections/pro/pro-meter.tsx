// How loud the edit is while it plays. YouTube turns louder videos down to about -14 LUFS.
import { useRef, useState, useEffect } from 'react';

import { Box, Stack, Tooltip } from '@mui/material';

import { MIX, useLevels, useEngine } from './engine';
import { mono } from '../editor/editor-controls';

export const FLOOR = -60;
const share = (db: number) => Math.max(0, Math.min(100, (1 - db / FLOOR) * 100));
const text = (value?: number | null) => (typeof value === 'number' ? value.toFixed(1) : '–');

/** One channel. It falls slowly enough to read, and its peak stays for a moment. */
export function Bar({ db, live, label }: { db: number; live: boolean; label: string }) {
  const [shown, show] = useState({ level: FLOOR, peak: FLOOR });
  const heard = useRef(FLOOR);
  heard.current = live ? db : FLOOR;
  useEffect(() => {
    let last = performance.now();
    let held = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      const passed = (now - last) / 1000;
      last = now;
      show((old) => {
        const level = Math.max(heard.current, FLOOR, old.level - 26 * passed);
        if (level >= old.peak) held = now;
        const rest = now - held > 1200 ? old.peak - 30 * passed : old.peak;
        const peak = Math.max(level, rest);
        return level === old.level && peak === old.peak ? old : { level, peak };
      });
    }, 50);
    return () => clearInterval(timer);
  }, []);
  return (
    <Box
      role="meter"
      aria-label={label}
      aria-valuemin={FLOOR}
      aria-valuemax={0}
      aria-valuenow={Math.round(shown.level)}
      sx={{ position: 'relative', flex: 1, overflow: 'hidden', bgcolor: 'background.default' }}
    >
      <Box
        sx={{
          inset: 0,
          position: 'absolute',
          background: 'linear-gradient(to top, #35B48F 0 70%, #FFAE12 85%, #FF5A3C 96%)',
        }}
        style={{ clipPath: 'inset(' + (100 - share(shown.level)) + '% 0 0 0)' }}
      />
      <Box
        sx={{ left: 0, right: 0, height: 2, position: 'absolute', bgcolor: 'text.primary' }}
        style={{ bottom: share(shown.peak) + '%', opacity: shown.peak > FLOOR ? 0.8 : 0 }}
      />
    </Box>
  );
}

export function LevelMeter() {
  const { playing } = useEngine();
  const { strips, loudness } = useLevels();
  const [left = FLOOR, right = left] = strips[MIX] ?? [];
  const over = (loudness?.truePeak ?? FLOOR) > -1;
  return (
    <Stack
      role="group"
      aria-label="Sound level"
      sx={{ width: 78, height: 1, p: 0.75, gap: 0.75, flexShrink: 0, bgcolor: 'background.paper' }}
    >
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 0.5 }}>
        <Bar db={left} live={playing} label="Left" />
        <Bar db={right} live={playing} label="Right" />
        <Stack
          justifyContent="space-between"
          sx={{ fontSize: 9, fontFamily: mono, color: 'text.secondary' }}
        >
          {[0, -12, -24, -36, -48, -60].map((db) => (
            <span key={db}>{db}</span>
          ))}
        </Stack>
      </Box>
      <Tooltip
        placement="left"
        title="Since playback began: the whole edit, the last 3 seconds and the highest peak. YouTube aims at about -14 LUFS, with peaks under -1."
      >
        <Box sx={{ fontFamily: mono, fontSize: 10, lineHeight: 1.45, color: 'text.secondary' }}>
          <Box sx={{ color: 'text.primary' }}>{text(loudness?.integrated)} LUFS</Box>
          <div>{text(loudness?.shortTerm)} 3 s</div>
          <Box sx={{ color: over ? 'warning.main' : 'inherit' }}>
            {text(loudness?.truePeak)} peak
          </Box>
        </Box>
      </Tooltip>
    </Stack>
  );
}
