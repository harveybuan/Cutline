// The colours kept with the project, offered beside every colour field.
import { useState, useEffect } from 'react';

import Stack from '@mui/material/Stack';
import ButtonBase from '@mui/material/ButtonBase';

import { ask, run, useEngine } from './engine';

type Kept = { color: string; name: string | null };

export function usePalette() {
  const { state } = useEngine();
  const [colours, set] = useState<Kept[]>([]);
  useEffect(() => {
    let open = true;
    ask<Kept[]>('palette')
      .then((next) => open && set(next))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [state?.revision, state?.path]);
  return {
    colours,
    change: (command: string, input: Record<string, unknown>) => run(command, input),
  };
}

export function Swatches({ label, onPick }: { label: string; onPick: (color: string) => void }) {
  const { colours } = usePalette();
  if (!colours.length) return null;
  return (
    <Stack
      direction="row"
      flexWrap="wrap"
      gap={0.5}
      role="group"
      aria-label={`Colours for ${label}`}
    >
      {colours.map(({ color, name }) => (
        <ButtonBase
          key={color}
          title={name || color}
          aria-label={`${label}: ${name || color}`}
          onClick={() => onPick(color.toLowerCase())}
          sx={{
            width: 16,
            height: 16,
            borderRadius: 0.5,
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: color,
          }}
        />
      ))}
    </Stack>
  );
}
