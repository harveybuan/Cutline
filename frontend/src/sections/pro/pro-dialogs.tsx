// Runs a command chosen in a menu, asking for its inputs first when it needs them.
import type { BinItem, Command } from './engine-types';
import type { Field, Values } from './pro-commands';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { Sheet } from '../studio/studio-controls';
import { Pick, perform, useQuery } from './pro-fields';
import { seconds } from './engine-types';
import { clean, toInput, needsForm } from './pro-commands';
import { notify, pickSave, pickFiles, useEngine, useCommands } from './engine';
import { SIZES, sized, formOf, writes, startValues, choicesFor, extensionsFor } from './pro-forms';

function Input({
  id,
  field,
  value,
  error,
  change,
}: {
  id: string;
  field: Field;
  value: string | boolean | undefined;
  error?: string;
  change: (value: string | boolean) => void;
}) {
  const { sequence, project } = useEngine();
  // Fonts and export presets are lists only the engine has.
  type Named = { family?: string; name?: string };
  const list = useQuery<Named[] | { presets?: Named[] }>(
    id === 'file.replaceFonts'
      ? 'fonts.list'
      : id === 'file.exportMedia'
        ? 'export.presets.list'
        : 'state.inspect'
  );
  const entries = Array.isArray(list) ? list : (list?.presets ?? []);
  const names = entries.map((e) => e.family ?? e.name ?? '');
  const offered = choicesFor(id, field.name, {
    sequence,
    files: (project?.root.children ?? []) as BinItem[],
    fonts: names,
    presets: names,
  });
  const label =
    field.label ?? field.name.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
  const text = String(value ?? '');
  if (field.kind === 'bool')
    return (
      <FormControlLabel
        label={label}
        control={<Switch checked={value === true} onChange={(e) => change(e.target.checked)} />}
      />
    );
  if (field.name === 'marker' && id === 'markers.edit')
    return (
      <Pick
        label={label}
        value={text}
        onChange={change}
        choices={(sequence?.markers ?? []).map((m) => [
          String(m.id),
          `${seconds(m.start).toFixed(2)} s  ${m.name}`,
        ])}
      />
    );
  const choices = offered ?? field.choices;
  if (choices) {
    const own = choices.some((c) => (typeof c === 'string' ? c : c[0]) === '');
    return (
      <Pick
        label={label}
        value={text}
        onChange={change}
        choices={[
          ...(field.required || own ? [] : [['', 'Default'] as [string, string]]),
          ...choices,
        ]}
      />
    );
  }
  const file = field.kind === 'path' || field.kind === 'paths';
  const browse = async () => {
    const extensions = extensionsFor(id);
    if (writes(id)) {
      const path = await pickSave(`Untitled.${extensions[0]}`, extensions);
      if (path) change(path);
    } else {
      const paths = await pickFiles(extensions, field.kind === 'paths');
      if (paths.length) change(paths.join('\n'));
    }
  };
  const input = (
    <TextField
      fullWidth
      size="small"
      label={label}
      value={text}
      type={field.kind === 'color' ? 'color' : 'text'}
      multiline={field.kind === 'paths' || field.kind === 'json' || field.name === 'text'}
      required={field.required}
      error={Boolean(error)}
      helperText={
        error ??
        (field.kind === 'ticks' ? 'Seconds' : field.kind === 'ids' ? 'Numbers, with commas' : '')
      }
      onChange={(event) => change(event.target.value)}
      slotProps={{ inputLabel: field.kind === 'color' ? { shrink: true } : {} }}
    />
  );
  if (!file) return input;
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start">
      {input}
      <Button variant="outlined" onClick={() => void browse()} sx={{ flexShrink: 0 }}>
        Choose file
      </Button>
    </Stack>
  );
}

function CommandForm({ command, close }: { command: Command; close: () => void }) {
  const { sequence } = useEngine();
  const [fields] = useState(() => formOf(command));
  const [values, setValues] = useState<Values>(() => startValues(command.id, fields, sequence));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const { input, errors: found } = toInput(fields, values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const result = await perform(command.id, input);
    setBusy(false);
    if (result !== undefined) close();
  };
  return (
    <Sheet title={clean(command.label).replace(/…$/, '')} close={close}>
      <Stack
        component="form"
        noValidate
        spacing={2}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {command.blocked && (
          <Typography variant="body2" color="warning.main">
            {clean(command.blocked)}
          </Typography>
        )}
        {sized(command.id) && (
          <Box
            role="group"
            aria-label="Frame size"
            sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}
          >
            {SIZES.map(([name, width, height]) => (
              <Chip
                key={name}
                label={name}
                color={
                  values.width === String(width) && values.height === String(height)
                    ? 'primary'
                    : 'default'
                }
                onClick={() =>
                  setValues({ ...values, width: String(width), height: String(height) })
                }
              />
            ))}
          </Box>
        )}
        {fields.map((field) => (
          <Input
            key={field.name}
            id={command.id}
            field={field}
            value={values[field.name]}
            error={errors[field.name]}
            change={(value) => setValues((old) => ({ ...old, [field.name]: value }))}
          />
        ))}
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button color="inherit" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy}>
            OK
          </Button>
        </Stack>
      </Stack>
    </Sheet>
  );
}

export function CommandDialogs() {
  const commands = useCommands();
  const latest = useRef(commands);
  latest.current = commands;
  const [command, setCommand] = useState<Command>();
  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      const found = latest.current.find((c) => c.id === id);
      // Details are edited in their own panel, one box each.
      if (id === 'clip.editMetadata')
        window.dispatchEvent(new CustomEvent('cutline-panel', { detail: 'info' }));
      else if (!found) notify('That command is not ready yet. Try again.', true);
      else if (!found.blocked && needsForm(found)) setCommand(found);
      // A blocked command is still sent, so the engine can say why.
      else void perform(id);
    };
    window.addEventListener('cutline-command', open);
    return () => window.removeEventListener('cutline-command', open);
  }, []);
  return command ? (
    <CommandForm key={command.id} command={command} close={() => setCommand(undefined)} />
  ) : null;
}
