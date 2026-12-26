// The settings window. Every value is read from the engine again after it is changed.
import type { Line } from './pro-settings-list';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { AppearanceFields } from 'src/ui/appearance-fields';

import { clean } from './pro-commands';
import { ask, query, notify, pickSave, pickFiles, pickFolder } from './engine';
import { SECTIONS } from './pro-settings-list';
import { Sheet } from '../studio/studio-controls';
import { labelOf } from './pro-panels';
import { useLabels } from './pro-labels';
import { LABELS } from './pro-label-names';
import { Pick, send, Entry, Colour, perform, useQuery } from './pro-fields';

type Kind = {
  type: string;
  choices?: (string | { label: string; value: string })[];
  min?: number;
  max?: number;
  unit?: string;
  unitKey?: string;
};
type Setting = { key: string; kind: Kind; value: unknown; enabledBy: string | null };
type Schema = { categories: { fields: Setting[] }[] };
type Cache = { files: number; bytes: number; location: string };

const size = (bytes: number) =>
  bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(2)} GB`;

/** A sound card, a microphone or a font, by name. */
function Named({
  label,
  value,
  kind,
  off,
  change,
}: {
  label: string;
  value: string;
  kind: string;
  off: boolean;
  change: (name: string) => void;
}) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let open = true;
    const list =
      kind === 'font'
        ? query<{ family: string }[]>('fonts.list').then((all) => all.map((f) => f.family))
        : kind === 'input'
          ? query<{ devices: string[] }>('audio.voiceover.settings').then((v) => v.devices)
          : ask<string[]>('outputs');
    list.then((next) => open && setNames([...new Set(next)])).catch(() => {});
    return () => {
      open = false;
    };
  }, [kind]);
  return (
    <Pick
      label={label}
      disabled={off}
      value={value}
      choices={[
        ...(kind === 'font' ? [] : [['', 'The one macOS uses'] as [string, string]]),
        // One that is unplugged stays chosen.
        ...(value && !names.includes(value) ? [value] : []),
        ...names,
      ]}
      onChange={change}
    />
  );
}

function Control({
  line: [key, label, help],
  setting,
  unit,
  off,
  set,
}: {
  line: Line;
  setting: Setting;
  unit?: Setting;
  off: boolean;
  set: (values: Record<string, unknown>) => void;
}) {
  const { kind, value } = setting;
  const { name } = useLabels();
  const note = help && (
    <Typography variant="caption" color="text.secondary">
      {help}
    </Typography>
  );
  let control;
  if (kind.type === 'bool')
    control = (
      <FormControlLabel
        label={label}
        disabled={off}
        control={
          <Switch checked={value === true} onChange={(e) => set({ [key]: e.target.checked })} />
        }
      />
    );
  else if (kind.type === 'device' || kind.type === 'font')
    control = (
      <Named
        label={label}
        value={String(value ?? '')}
        kind={key === 'audioHardware.defaultInput' ? 'input' : kind.type}
        off={off}
        change={(next) => set({ [key]: next })}
      />
    );
  else if (kind.type === 'path')
    control = (
      <Stack direction="row" spacing={1} alignItems="center">
        <Entry
          label={label}
          value={String(value ?? '')}
          onCommit={(path) => set({ [key]: path })}
        />
        <Button
          sx={{ flexShrink: 0 }}
          onClick={() => void pickFolder().then((path) => path && set({ [key]: path }))}
        >
          Choose
        </Button>
      </Stack>
    );
  else if (kind.choices)
    control = (
      <Pick
        label={label}
        disabled={off}
        value={String(value)}
        choices={kind.choices.map((c): [string, string] =>
          typeof c === 'string'
            ? [c, key.startsWith('labels.') ? name(c) : c]
            : [c.value, key.startsWith('labels.') ? name(c.value) : clean(c.label)]
        )}
        onChange={(next) => set({ [key]: next })}
      />
    );
  else {
    const number = kind.type !== 'text' && typeof value === 'number';
    const suffix = kind.unit && kind.type !== 'duration' ? `, ${kind.unit}` : '';
    control = (
      <Stack direction="row" spacing={1}>
        <Entry
          number={number}
          label={label + suffix}
          value={String(value)}
          onCommit={(text) => {
            if (!number) set({ [key]: text });
            else if (text.trim() && Number.isFinite(Number(text))) set({ [key]: Number(text) });
          }}
        />
        {unit && kind.unitKey && (
          <Pick
            label={`${label}, unit`}
            value={String(unit.value)}
            choices={['frames', 'seconds']}
            onChange={(next) => set({ [kind.unitKey!]: next })}
          />
        )}
      </Stack>
    );
  }
  return (
    <Box>
      {control}
      {note && <Box>{note}</Box>}
    </Box>
  );
}

function CacheTools({ again }: { again: () => void }) {
  const [moved, setMoved] = useState(0);
  const cache = useQuery<Cache>('mediaCache.info', {}, moved);
  const [asking, setAsking] = useState(false);
  if (!cache) return null;
  const clear = async () => {
    setAsking(false);
    if ((await perform('mediaCache.clean', { all: true })) === undefined) return;
    notify('The media cache was cleared');
    setMoved((n) => n + 1);
    again();
  };
  return (
    <Stack spacing={1} alignItems="flex-start">
      <Typography variant="body2">
        {cache.files} files, {size(cache.bytes)}
      </Typography>
      {asking ? (
        <Stack role="alert" spacing={1}>
          <Typography variant="body2">
            This deletes the {cache.files} cache files in “{clean(cache.location)}”: sound wave
            drawings, converted sound and analysis results. Your videos, projects and exports are
            not touched.
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button color="inherit" onClick={() => setAsking(false)}>
              Keep them
            </Button>
            <Button color="error" variant="contained" onClick={() => void clear()}>
              Delete cache files
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Button variant="outlined" disabled={!cache.files} onClick={() => setAsking(true)}>
          Clear media cache
        </Button>
      )}
    </Stack>
  );
}

function ColourTools({ close }: { close: () => void }) {
  const go = (what: () => void) => () => {
    close();
    what();
  };
  return (
    <Stack direction="row" flexWrap="wrap" gap={1}>
      <Button variant="outlined" onClick={go(() => send('sequence.settings'))}>
        Settings of this sequence
      </Button>
      <Button
        onClick={go(() =>
          window.dispatchEvent(new CustomEvent('cutline-panel', { detail: 'color' }))
        )}
      >
        {`Open ${labelOf('color')}`}
      </Button>
    </Stack>
  );
}

/** How much of the room is in use. */
function MemoryUsed() {
  const [used, setUsed] = useState<{ count: number; bytes: number }>();
  useEffect(() => {
    let open = true;
    ask<{ pictures: { count: number; bytes: number } }>('system')
      .then((s) => open && setUsed(s.pictures))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, []);
  return used ? (
    <Typography variant="body2">
      {used.count} pictures, {size(used.bytes)}
    </Typography>
  ) : null;
}

type LabelSet = { name: string; builtin: boolean; labels: { name: string; color: string }[] };
function LabelTools({ set }: { set: (values: Record<string, unknown>) => void }) {
  const { name, colour } = useLabels();
  const [again, setAgain] = useState(0);
  const sets = useQuery<{ presets: LabelSet[] }>('labels.presets', {}, again);
  const change = async (command: string, input: Record<string, unknown>) => {
    await perform(command, input);
    setAgain((n) => n + 1);
  };
  /** A set lists its names and shades in the order of the labels. */
  const use = (chosen: LabelSet) =>
    set(
      Object.fromEntries(
        LABELS.slice(0, chosen.labels.length).flatMap((label, i) => [
          [`labels.colors.${label.toLowerCase()}.name`, chosen.labels[i].name],
          [`labels.colors.${label.toLowerCase()}.color`, chosen.labels[i].color],
        ])
      )
    );
  const load = async () => {
    const [path] = await pickFiles(['json']);
    if (path) await change('labels.importPreset', { path });
  };
  const save = async () => {
    const path = await pickSave('Labels.json', ['json']);
    if (path) await change('labels.exportPreset', { path });
  };
  return (
    <Stack spacing={1}>
      <Typography variant="body2" color="text.secondary">
        The name and shade of each label, everywhere in Cutline.
      </Typography>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        {sets?.presets.map((s) => (
          <Button
            key={s.name}
            size="small"
            variant="outlined"
            color="inherit"
            title={s.labels.map((l) => l.name).join(', ')}
            onClick={() => use(s)}
          >
            {s.labels.slice(0, 6).map((l) => (
              <Box
                key={l.name}
                component="span"
                sx={{ width: 8, height: 14, bgcolor: l.color, '&:last-of-type': { mr: 0.75 } }}
              />
            ))}
            {s.name}
          </Button>
        ))}
        {sets?.presets
          .filter((s) => !s.builtin)
          .map((s) => (
            <Button
              key={'x' + s.name}
              size="small"
              color="error"
              onClick={() => void change('labels.deletePreset', { name: s.name })}
            >
              Delete “{s.name}”
            </Button>
          ))}
        <Button size="small" onClick={() => void load()}>
          Import…
        </Button>
        <Button size="small" onClick={() => void save()}>
          Export…
        </Button>
      </Stack>
      {LABELS.map((label) => (
        <Stack key={label} direction="row" spacing={2} alignItems="center">
          <Entry
            label={label}
            value={name(label)}
            onCommit={(text) =>
              set({ [`labels.colors.${label.toLowerCase()}.name`]: text.trim() || label })
            }
          />
          <Colour
            label="Shade"
            name={`Shade of ${label}`}
            value={colour(label)}
            onCommit={(shade) => set({ [`labels.colors.${label.toLowerCase()}.color`]: shade })}
          />
        </Stack>
      ))}
    </Stack>
  );
}

export function EngineSettings({ section: first, close }: { section?: string; close: () => void }) {
  const [moved, setMoved] = useState(0);
  const [open, setOpen] = useState(first ?? SECTIONS[0].title);
  const schema = useQuery<Schema>('prefs.schema', {}, moved);
  const settings = new Map(
    (schema?.categories ?? []).flatMap((c) => c.fields).map((f) => [f.key, f])
  );
  const set = async (values: Record<string, unknown>) => {
    await perform('prefs.set', { values });
    setMoved((n) => n + 1);
  };
  const section = SECTIONS.find((s) => s.title === open)!;
  return (
    <Sheet title="Settings" close={close} wide>
      <Stack direction="row" spacing={2}>
        <Stack component="nav" aria-label="Settings sections" sx={{ flexShrink: 0, width: 150 }}>
          {SECTIONS.map((s) => (
            <Button
              key={s.title}
              color={s.title === open ? 'primary' : 'inherit'}
              aria-current={s.title === open ? 'page' : undefined}
              onClick={() => setOpen(s.title)}
              sx={{ justifyContent: 'flex-start' }}
            >
              {s.title}
            </Button>
          ))}
        </Stack>
        <Stack spacing={2} sx={{ flex: 1, minWidth: 0 }}>
          {section.help && (
            <Typography variant="body2" color="text.secondary">
              {section.help}
            </Typography>
          )}
          {section.title === 'Appearance' && <AppearanceFields />}
          {section.title === 'Colour' && <ColourTools close={close} />}
          {section.title === 'Memory' && <MemoryUsed />}
          {!schema && section.lines.length > 0 && (
            <Typography variant="body2">Reading the settings…</Typography>
          )}
          {section.lines.map((line) => {
            const setting = settings.get(line[0]);
            if (!setting) return null;
            const needs = setting.enabledBy ? settings.get(setting.enabledBy) : undefined;
            return (
              <Control
                key={line[0]}
                line={line}
                setting={setting}
                unit={setting.kind.unitKey ? settings.get(setting.kind.unitKey) : undefined}
                off={needs?.value === false}
                set={(values) => void set(values)}
              />
            );
          })}
          {section.title === 'Label colours' && <LabelTools set={(values) => void set(values)} />}
          {section.title === 'Media cache' && <CacheTools again={() => setMoved((n) => n + 1)} />}
        </Stack>
      </Stack>
    </Sheet>
  );
}
