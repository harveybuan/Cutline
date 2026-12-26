// Small controls of the title panels.
import { useRef } from 'react';

import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Slider from '@mui/material/Slider';
import Checkbox from '@mui/material/Checkbox';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import FormControlLabel from '@mui/material/FormControlLabel';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { typed } from './pro-graphics-model';
import { Entry, Colour } from './pro-fields';

/** A slider whose drag is one undo step. `begin` is true for the first change of a drag. */
export function Slide({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number, begin: boolean) => void;
}) {
  const dragging = useRef(false);
  return (
    <Stack direction="row" alignItems="center" spacing={1.5}>
      <Typography variant="caption" sx={{ width: 88, flexShrink: 0 }}>
        {label}
      </Typography>
      <Slider
        size="small"
        aria-label={label}
        step={step}
        min={Math.min(min, value)}
        max={Math.max(max, value)}
        value={value}
        valueLabelDisplay="auto"
        onChange={(_, next) => {
          onChange(next as number, !dragging.current);
          dragging.current = true;
        }}
        onChangeCommitted={() => {
          dragging.current = false;
        }}
      />
    </Stack>
  );
}

/** A number box that keeps what it had when the text is no number. */
export function Figure({
  label,
  value,
  min,
  max,
  onCommit,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onCommit: (value: number) => void;
}) {
  return (
    <Entry
      number
      label={label}
      value={String(Math.round(value * 100) / 100)}
      onCommit={(v) => {
        const n = typed(v, min, max);
        if (n !== undefined) onCommit(n);
      }}
    />
  );
}

export function Check({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <FormControlLabel
      label={label}
      disabled={disabled}
      control={
        <Checkbox size="small" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      }
    />
  );
}

/** A part of the look that is on or off, with its colour. */
export function Paint({
  label,
  on,
  colour,
  onSwitch,
  onColour,
}: {
  label: string;
  on: boolean;
  colour: string;
  onSwitch: (on: boolean) => void;
  onColour: (colour: string) => void;
}) {
  return (
    <Stack direction="row" alignItems="center" flexWrap="wrap" spacing={1}>
      <FormControlLabel
        label={label}
        sx={{ flex: 1 }}
        control={<Switch checked={on} onChange={(e) => onSwitch(e.target.checked)} />}
      />
      <Colour label={`${label} colour`} value={colour} onCommit={onColour} />
    </Stack>
  );
}

/** One of a few, side by side. */
export function Choose({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <ToggleButtonGroup
      exclusive
      size="small"
      aria-label={label}
      value={value}
      onChange={(_, next) => next !== null && onChange(next)}
      sx={{ flexWrap: 'wrap' }}
    >
      {choices.map(([id, name]) => (
        <ToggleButton key={id} value={id} sx={{ py: 0.25, textTransform: 'none' }}>
          {name}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

/** A plain text box that reports each change, for forms sent by a button. */
export function Box({
  label,
  value,
  onChange,
  number,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  number?: boolean;
}) {
  return (
    <TextField
      fullWidth
      size="small"
      label={label}
      type={number ? 'number' : 'text'}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
