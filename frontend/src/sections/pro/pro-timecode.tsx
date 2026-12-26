// Large clocks: where the playhead is, how long the edit is and what is marked, as timecode, in
// frames or in seconds.
import type { ReactNode } from 'react';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { useQuery, Pick } from './pro-fields';
import { ticks, TICKS } from './engine-types';
import { mono } from '../editor/editor-controls';
import { timecode } from './pro-timeline-math';
import { useEngine, usePlayhead } from './engine';

type Units = 'timecode' | 'frames' | 'seconds';
type Rate = { num: number; den: number };
/** A time in ticks the way the user wants to read it. */
export function written(time: number, rate: Rate, units: Units) {
  if (units === 'timecode') return timecode(time, rate);
  const inSeconds = time / TICKS;
  if (units === 'seconds') return inSeconds.toFixed(3) + ' s';
  return String(Math.round((inSeconds * rate.num) / rate.den));
}

function Clock({ name, children, large }: { name: string; children: ReactNode; large?: boolean }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {name}
      </Typography>
      <Box sx={{ fontFamily: mono, fontSize: large ? 34 : 20, lineHeight: 1.3 }}>{children}</Box>
    </Box>
  );
}

const KEY = 'cutline.clock-units';
export function TimecodePanel() {
  const { state, sequence } = useEngine();
  const playhead = usePlayhead();
  const [units, setUnits] = useState<Units>(() => {
    const kept = localStorage.getItem(KEY);
    return kept === 'frames' || kept === 'seconds' ? kept : 'timecode';
  });
  type Source = { item: number | null; playhead: number; fps: number };
  const source = useQuery<Source>('source.inspect');
  if (!sequence)
    return (
      <Typography variant="caption" color="text.secondary" sx={{ p: 2 }}>
        Open a sequence first.
      </Typography>
    );
  const rate = sequence.settings.frame_rate;
  const text = (time: number, own: Rate = rate) => written(time, own, units);
  const end = ticks(state?.duration ?? 0);
  const frame = (TICKS * rate.den) / rate.num;
  const from = sequence.in ?? 0;
  const to = sequence.out === null ? end : Math.min(end, sequence.out + frame);
  return (
    <Stack
      component="section"
      aria-label="Timecode"
      spacing={1.5}
      sx={{ p: 2, height: 1, overflow: 'auto', userSelect: 'text' }}
    >
      <Pick
        label="Show times as"
        value={units}
        choices={[
          ['timecode', 'Hours, minutes, seconds and frames'],
          ['frames', 'Frames'],
          ['seconds', 'Seconds'],
        ]}
        onChange={(next) => {
          localStorage.setItem(KEY, next);
          setUnits(next as Units);
        }}
      />
      <Clock name="Playhead" large>
        {text(ticks(playhead))}
      </Clock>
      <Clock name="Left to the end">{text(Math.max(0, end - ticks(playhead)))}</Clock>
      <Clock name="Length of the edit">{text(end)}</Clock>
      <Clock name="In">{sequence.in === null ? '–' : text(sequence.in)}</Clock>
      <Clock name="Out">{sequence.out === null ? '–' : text(sequence.out)}</Clock>
      <Clock name="From in to out">{text(Math.max(0, to - from))}</Clock>
      {source?.item && (
        <Clock name="Source">{text(source.playhead, { num: source.fps, den: 1 })}</Clock>
      )}
    </Stack>
  );
}
