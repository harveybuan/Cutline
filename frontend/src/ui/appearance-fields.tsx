// Language, shades and size of the whole app, and whether it looks for newer versions. The same
// fields in both settings windows.
import type { Start, Accent, LookName } from './appearance';
import type { Language } from './languages';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { UpdateFields } from '../sections/studio/update-fields';
import { LANGUAGES } from './languages';
import {
  LOOKS,
  ZOOMS,
  STARTS,
  ACCENTS,
  LOOK_NAMES,
  START_NAMES,
  ACCENT_NAMES,
  setAppearance,
  useAppearance,
} from './appearance';

const FLAGS: ['contrast' | 'motion' | 'tips', string][] = [
  ['contrast', 'Stronger text and lines'],
  ['motion', 'Let menus and windows move'],
  ['tips', 'Show the names of buttons under the pointer'],
];

export function AppearanceFields() {
  const { language, look, zoom, accent, start, ...flags } = useAppearance();
  const [failed, setFailed] = useState(false);
  const set = (change: Parameters<typeof setAppearance>[0]) => {
    setFailed(false);
    setAppearance(change).catch(() => setFailed(true));
  };
  return (
    <Stack spacing={2}>
      <TextField
        select
        fullWidth
        size="small"
        label="Language of Cutline"
        value={language}
        onChange={(e) => set({ language: e.target.value as Language })}
      >
        {LANGUAGES.map(([code, name]) => (
          // Always in its own language, so everybody finds theirs.
          <MenuItem key={code} value={code} lang={code} translate="no">
            {name}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        size="small"
        label="Shades"
        value={look}
        onChange={(e) => set({ look: e.target.value as LookName })}
      >
        {LOOKS.map((name) => (
          <MenuItem key={name} value={name}>
            {LOOK_NAMES[name]}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        size="small"
        label="Size of the interface"
        value={String(zoom)}
        onChange={(e) => set({ zoom: Number(e.target.value) })}
      >
        {ZOOMS.map((z) => (
          <MenuItem key={z} value={String(z)}>
            {Math.round(z * 100)}%
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        size="small"
        label="Colour of what is chosen"
        value={accent}
        onChange={(e) => set({ accent: e.target.value as Accent })}
      >
        {ACCENTS.map((name) => (
          <MenuItem key={name} value={name}>
            {ACCENT_NAMES[name]}
          </MenuItem>
        ))}
      </TextField>
      <Stack>
        {FLAGS.map(([name, label]) => (
          <FormControlLabel
            key={name}
            label={label}
            control={
              <Switch checked={flags[name]} onChange={(e) => set({ [name]: e.target.checked })} />
            }
          />
        ))}
      </Stack>
      <TextField
        select
        fullWidth
        size="small"
        label="When Cutline starts, open"
        value={start}
        onChange={(e) => set({ start: e.target.value as Start })}
      >
        {STARTS.map((name) => (
          <MenuItem key={name} value={name}>
            {START_NAMES[name]}
          </MenuItem>
        ))}
      </TextField>
      <UpdateFields />
      {failed && (
        <Typography role="alert" variant="body2" color="error">
          That could not be changed.
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary">
        The darkest shade is best for judging colour. Messages from the editing engine are in
        English. Translations were made with the help of AI, so some may read oddly.
      </Typography>
    </Stack>
  );
}
