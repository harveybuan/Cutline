// The settings of an export as controls, folded by subject.
import type { ReactNode } from 'react';
import type { Ctx, Field, Group } from './pro-export-settings';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Accordion from '@mui/material/Accordion';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';

import { Icon } from 'src/ui/icon';

import { Pick } from './pro-fields';
import { pickFiles } from './engine';
import { read, visible, parseNumber } from './pro-export-settings';

export function Fold({
  title,
  children,
  open,
  onOpen,
}: {
  title: string;
  children: ReactNode;
  open?: boolean;
  onOpen?: (open: boolean) => void;
}) {
  return (
    <Accordion
      disableGutters
      variant="outlined"
      expanded={open}
      onChange={onOpen && ((_, next) => onOpen(next))}
      slotProps={{ transition: { unmountOnExit: true } }}
    >
      <AccordionSummary
        expandIcon={<Icon icon="material-symbols:keyboard-arrow-down-rounded" width={20} />}
      >
        <Typography variant="subtitle2">{title}</Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={2}>{children}</Stack>
      </AccordionDetails>
    </Accordion>
  );
}

function NumberBox({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const { scale = 1, min, max } = field.number!;
  const shown = typeof value === 'number' ? String(value / scale) : '';
  const wrong = draft !== undefined && draft !== '' && parseNumber(field, draft) === undefined;
  return (
    <TextField
      size="small"
      type="number"
      label={field.label}
      value={draft ?? shown}
      error={wrong}
      helperText={wrong ? `Between ${min} and ${max}` : field.help}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        // An empty box goes back to what the preset has.
        if (text === '') onChange(undefined);
        else {
          const next = parseNumber(field, text);
          if (next !== undefined) onChange(next);
        }
      }}
      onBlur={() => setDraft(undefined)}
    />
  );
}

function Control({
  field,
  ctx,
  onChange,
}: {
  field: Field;
  ctx: Ctx;
  onChange: (path: string, value: unknown) => void;
}) {
  const value = read(ctx.settings, field.path) ?? null;
  const set = (next: unknown) => onChange(field.path, next);
  if (field.kind === 'number') return <NumberBox field={field} value={value} onChange={set} />;
  if (field.kind === 'text')
    return (
      <TextField
        size="small"
        label={field.label}
        helperText={field.help}
        value={(value as string) ?? ''}
        onChange={(event) => set(event.target.value)}
      />
    );
  if (field.kind === 'switch')
    return (
      <Stack>
        <FormControlLabel
          label={field.label}
          control={
            <Switch checked={value === true} onChange={(event) => set(event.target.checked)} />
          }
        />
        {field.help && (
          <Typography variant="caption" color="text.secondary">
            {field.help}
          </Typography>
        )}
      </Stack>
    );
  if (field.kind === 'image')
    return (
      <Stack direction="row" spacing={1} alignItems="center">
        <Button
          variant="outlined"
          sx={{ flexShrink: 0 }}
          onClick={() => void pickFiles(['png', 'jpg', 'jpeg']).then(([path]) => path && set(path))}
        >
          Choose picture
        </Button>
        <Typography variant="caption" noWrap title={String(value ?? '')} sx={{ minWidth: 0 }}>
          {String(value || 'No picture chosen')}
        </Typography>
      </Stack>
    );
  const choices = field.choices!(ctx);
  return (
    <Stack>
      <Pick
        label={field.label}
        value={JSON.stringify(value)}
        choices={choices.map(([v, name]): [string, string] => [JSON.stringify(v), name])}
        onChange={(next) => set(JSON.parse(next))}
      />
      {field.help && (
        <Typography variant="caption" color="text.secondary">
          {field.help}
        </Typography>
      )}
    </Stack>
  );
}

export function Fields({
  group,
  ctx,
  onChange,
}: {
  group: Group;
  ctx: Ctx;
  onChange: (path: string, value: unknown) => void;
}) {
  return visible(ctx, group).map((field) => (
    <Control key={field.path} field={field} ctx={ctx} onChange={onChange} />
  ));
}

const GROUPS: [Group, string][] = [
  ['video', 'Video'],
  ['sound', 'Sound'],
  ['captions', 'Captions'],
  ['effects', 'Effects'],
  ['details', 'Details'],
];

/** Everything a beginner can leave as it is. A group with nothing for this format is left out. */
export function Folds({
  ctx,
  onChange,
}: {
  ctx: Ctx;
  onChange: (path: string, value: unknown) => void;
}) {
  return (
    <div>
      {GROUPS.filter(([group]) => visible(ctx, group).length).map(([group, title]) => (
        <Fold key={group} title={title}>
          <Fields group={group} ctx={ctx} onChange={onChange} />
        </Fold>
      ))}
    </div>
  );
}
