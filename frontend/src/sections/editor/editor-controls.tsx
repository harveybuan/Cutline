// Compact editor controls shared by the preview, inspector and tracks.
import type { ReactNode } from 'react';
import type { IconifyName } from 'src/components/iconify';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import InputBase from '@mui/material/InputBase';
import IconButton from '@mui/material/IconButton';

import { Iconify } from 'src/components/iconify';

import { clamp, parseTime, formatTime } from './editor-timeline';

export const mono = '"SFMono-Regular", Menlo, Monaco, monospace';

export function Tool({
  label,
  icon,
  onClick,
  active,
  disabled,
  size = 19,
}: {
  label: string;
  icon: IconifyName;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  size?: number;
}) {
  return (
    <Tooltip title={label} enterDelay={420}>
      <span style={{ display: 'inline-flex' }}>
        <IconButton
          size="small"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          sx={{
            borderRadius: 1,
            width: 30,
            height: 30,
            color: active ? 'primary.main' : 'text.secondary',
            bgcolor: active ? 'action.selected' : 'transparent',
            '&:hover': { color: active ? 'primary.main' : 'text.primary' },
          }}
        >
          <Iconify icon={icon} width={size} />
        </IconButton>
      </span>
    </Tooltip>
  );
}

export function PanelBar({
  icon,
  title,
  children,
}: {
  icon: IconifyName;
  title: string;
  children?: ReactNode;
}) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={1}
      sx={{ flexShrink: 0, height: 47, px: 2 }}
    >
      <Iconify icon={icon} width={18} sx={{ color: 'text.secondary' }} />
      <Box component="h2" sx={{ flex: 1, m: 0, fontSize: 13, fontWeight: 700 }}>
        {title}
      </Box>
      {children}
    </Stack>
  );
}

type ValueProps = {
  label: string;
  value: number;
  onCommit: (n: number) => void;
  time?: boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  inline?: boolean;
  disabled?: boolean;
};

export function Value({
  label,
  value,
  onCommit,
  time,
  min = 0,
  max = Infinity,
  step = 1,
  unit,
  inline,
  disabled,
}: ValueProps) {
  const [draft, setDraft] = useState<string>();
  const formatted = time ? formatTime(value) : String(+value.toFixed(2));
  const parsed =
    draft === undefined || !draft.trim() ? undefined : time ? parseTime(draft) : Number(draft);
  const invalid = draft !== undefined && (!Number.isFinite(parsed) || parsed === undefined);
  const update = (next: number) => {
    const bounded = clamp(next, min, max);
    if (Math.abs(bounded - value) > 0.000001) onCommit(bounded);
  };
  return (
    <InputBase
      size="small"
      disabled={disabled}
      value={draft ?? formatted}
      title={label}
      inputProps={{
        'aria-label': label,
        'aria-invalid': invalid,
        inputMode: time ? 'text' : 'decimal',
      }}
      endAdornment={
        unit && (
          <Box component="span" sx={{ pr: 1, color: 'text.secondary', fontSize: 11 }}>
            {unit}
          </Box>
        )
      }
      onFocus={(event) => {
        event.target.select();
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (parsed !== undefined && !invalid) update(parsed);
        setDraft(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
        if (event.key === 'Escape') {
          setDraft(undefined);
          event.stopPropagation();
        }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          update(
            ((invalid ? undefined : parsed) ?? value) +
              (event.key === 'ArrowUp' ? step : -step) * (event.shiftKey ? 10 : 1)
          );
          setDraft(undefined);
        }
      }}
      sx={{
        minWidth: 0,
        width: inline ? (formatted.length > 10 ? 113 : 88) : 1,
        height: 28,
        borderRadius: 0.9,
        bgcolor: inline ? 'transparent' : 'background.default',
        border: '1px solid',
        borderColor: invalid ? 'error.main' : inline ? 'transparent' : 'divider',
        '&:hover': { borderColor: 'text.disabled' },
        '&.Mui-focused': { borderColor: invalid ? 'error.main' : 'primary.main' },
        color: inline ? 'primary.main' : 'text.primary',
        fontWeight: inline ? 600 : 500,
        fontFamily: mono,
        fontSize: inline ? 12 : 11.5,
        '&& input': {
          fontSize: inline ? 12 : 11.5,
          minWidth: 0,
          px: inline ? 0.25 : 0.85,
          py: 0,
          textAlign: inline ? 'center' : 'left',
        },
      }}
    />
  );
}
