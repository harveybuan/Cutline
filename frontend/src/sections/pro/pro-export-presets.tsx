// Choosing a preset, and keeping the user's own.
import type { Preset } from './pro-export-settings';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import Autocomplete from '@mui/material/Autocomplete';

import { run, notify, pickSave, pickFiles } from './engine';
import { group, searchPresets } from './pro-export-settings';

export function Presets({
  list,
  chosen,
  onChoose,
  onChanged,
  current,
}: {
  list: Preset[];
  chosen?: Preset;
  onChoose: (name: string) => void;
  /** The list of presets is to be read again. */
  onChanged: () => void;
  /** The present settings, to save under a name. */
  current: () => Record<string, unknown>;
}) {
  const [name, setName] = useState<string>();
  const [sure, setSure] = useState(false);
  const found = searchPresets(list, '');
  // Grouped lists need each group in one piece.
  const order = [...new Set(found.map(group))];
  const sorted = order.flatMap((g) => found.filter((p) => group(p) === g));

  const save = async () => {
    const wanted = name!.trim();
    const { format, settings } = current();
    const saved = await run('export.presets.save', {
      name: wanted,
      from: chosen!.name,
      settings: settings ?? {},
      ...(format ? { format } : {}),
    });
    if (!saved) return;
    setName(undefined);
    onChanged();
    onChoose(wanted);
  };
  const importFile = async () => {
    const [path] = await pickFiles(['json']);
    if (!path) return;
    const reply = await run<{ imported: string[] }>('export.presets.import', { path });
    if (!reply) return;
    onChanged();
    notify(`Imported ${reply.imported.length} preset(s)`);
  };
  const exportFile = async () => {
    const own = list.filter((p) => !p.builtin);
    const names = chosen && !chosen.builtin ? [chosen.name] : own.map((p) => p.name);
    if (!names.length) return notify('Save a preset of your own first.', true);
    const path = await pickSave(`${names.length === 1 ? names[0] : 'Export presets'}.json`, [
      'json',
    ]);
    if (path && (await run('export.presets.export', { path, names }))) notify('Presets saved');
    return undefined;
  };

  return (
    <Stack spacing={1}>
      <Autocomplete
        size="small"
        disableClearable
        options={sorted}
        groupBy={group}
        value={chosen ?? (null as unknown as Preset)}
        getOptionLabel={(p) => p?.name ?? ''}
        isOptionEqualToValue={(a, b) => a.name === b.name}
        filterOptions={(options, state) =>
          // The field shows the chosen name until something else is typed.
          state.inputValue === chosen?.name
            ? options
            : order.flatMap((g) =>
                searchPresets(options, state.inputValue).filter((p) => group(p) === g)
              )
        }
        onChange={(_, next) => {
          setSure(false);
          onChoose(next.name);
        }}
        renderInput={(props) => <TextField {...props} label="Preset (type to search)" />}
      />
      {chosen && (
        <Typography variant="caption" color="text.secondary">
          {chosen.description}
        </Typography>
      )}
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.5}>
        <Button
          size="small"
          aria-pressed={chosen?.favorite ?? false}
          disabled={!chosen}
          onClick={() =>
            void run('export.presets.favorite', {
              name: chosen!.name,
              favorite: !chosen!.favorite,
            }).then(onChanged)
          }
        >
          {chosen?.favorite ? 'Remove favourite' : 'Make favourite'}
        </Button>
        <Button size="small" disabled={!chosen} onClick={() => setName('')}>
          Save as…
        </Button>
        {chosen && !chosen.builtin && (
          <Button
            size="small"
            color={sure ? 'error' : 'primary'}
            onBlur={() => setSure(false)}
            onClick={() => {
              if (!sure) return setSure(true);
              setSure(false);
              return void run('export.presets.delete', { name: chosen.name }).then(() => {
                onChoose('');
                onChanged();
              });
            }}
          >
            {sure ? 'Press again to delete' : 'Delete'}
          </Button>
        )}
        <Button size="small" onClick={() => void importFile()}>
          Import…
        </Button>
        <Button size="small" onClick={() => void exportFile()}>
          Export presets…
        </Button>
      </Stack>
      {name !== undefined && (
        <Stack
          component="form"
          direction="row"
          spacing={1}
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) void save();
          }}
        >
          <TextField
            autoFocus
            fullWidth
            size="small"
            label="Name of the new preset"
            helperText={
              list.some((p) => !p.builtin && p.name === name.trim())
                ? 'Replaces your preset of this name'
                : undefined
            }
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={!name.trim()}>
            Save
          </Button>
          <Button color="inherit" onClick={() => setName(undefined)}>
            Cancel
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
