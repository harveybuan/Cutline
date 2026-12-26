// The pieces of the sound panel: a titled section, a slider, a switched fix and remixing.
import type { ReactNode } from 'react';
import type { Chosen } from './pro-values';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';

import { run } from './engine';
import { Range } from './pro-params';
import { seconds } from './engine-types';
import { Value } from '../editor/editor-controls';

export type Slot = { on: boolean; amount: number };
export type Change = (
  key: string,
  value: unknown,
  gesture?: { begin: boolean }
) => Promise<unknown>;

export function Section({
  title,
  on,
  onSwitch,
  children,
}: {
  title: string;
  on?: boolean;
  onSwitch?: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Stack spacing={1} sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography component="h3" variant="subtitle2" sx={{ fontSize: 12.5 }}>
          {title}
        </Typography>
        {onSwitch && (
          <Switch
            size="small"
            checked={!!on}
            slotProps={{ input: { 'aria-label': title + ' on' } }}
            onChange={(_, next) => onSwitch(next)}
          />
        )}
      </Stack>
      {children}
    </Stack>
  );
}

export function Level({
  label,
  name,
  value,
  min,
  max,
  unit,
  step = 0.1,
  change,
}: {
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  step?: number;
  change: Change;
}) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Range
        label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        unit={unit}
        hard={{ min, max }}
        onSet={(next, gesture) => change(name, next, gesture && { begin: gesture.begin })}
      />
    </Box>
  );
}

/** A fix with its own switch and strength from 0 to 10. */
export function Fix({
  label,
  name,
  slot,
  change,
}: {
  label: string;
  name: string;
  slot: Slot;
  change: Change;
}) {
  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="caption">{label}</Typography>
        <Switch
          size="small"
          checked={slot.on}
          slotProps={{ input: { 'aria-label': label } }}
          onChange={(_, on) => void change(name + '.on', on)}
        />
      </Stack>
      {slot.on && (
        <Level
          label={label + ' amount'}
          name={name + '.amount'}
          value={slot.amount}
          min={0}
          max={10}
          change={change}
        />
      )}
    </Box>
  );
}

export function Remix({ clip }: { clip: Chosen }) {
  const [length, setLength] = useState(() => seconds(clip.duration));
  const [segments, setSegments] = useState(50);
  const [variations, setVariations] = useState(50);
  return (
    <Section title="Remix to length">
      <Stack direction="row" alignItems="center" spacing={1}>
        <Box sx={{ width: 90 }}>
          <Value
            label="New length in seconds"
            value={length}
            min={1}
            unit="s"
            onCommit={setLength}
          />
        </Box>
        <Button
          size="small"
          variant="contained"
          onClick={() =>
            void run('clip.remix', { clip: clip.clip, seconds: length, segments, variations })
          }
        >
          Remix
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={() => void run('clip.remix.revert', { clip: clip.clip })}
        >
          Revert
        </Button>
      </Stack>
      {(
        [
          ['Longer or shorter segments', segments, setSegments],
          ['Variation', variations, setVariations],
        ] as const
      ).map(([label, value, set]) => (
        <Box key={label}>
          <Typography variant="caption" color="text.secondary">
            {label}
          </Typography>
          <Range
            label={label}
            value={value}
            min={0}
            max={100}
            step={1}
            hard={{ min: 0, max: 100 }}
            onSet={async (next) => set(next as number)}
          />
        </Box>
      ))}
    </Section>
  );
}
