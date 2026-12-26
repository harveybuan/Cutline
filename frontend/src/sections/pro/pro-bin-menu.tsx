// How the project panel shows its files: the view, its size, its columns and saved ways to look.
import type { View, PanelView } from './pro-bin-model';

import { useRef, useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import Popover from '@mui/material/Popover';
import Checkbox from '@mui/material/Checkbox';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { Pick, useQuery } from './pro-fields';
import { Tool } from '../editor/editor-controls';

type Preset = { slot: number; name: string | null };
const VIEWS: [View, string][] = [
  ['list', 'List with columns'],
  ['icon', 'Pictures'],
  ['freeform', 'Placed freely'],
];

export function BinViewMenu({
  view: panel,
  again,
  set,
}: {
  view?: PanelView;
  /** Changes when a view was saved or removed. */
  again: number;
  set: (command: string, input: Record<string, unknown>) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  const holder = useRef<HTMLSpanElement>(null);
  const [name, setName] = useState('');
  const [size, setSize] = useState<number>();
  const presets = useQuery<{ presets: Preset[] }>('project.viewPreset.list', {}, again);
  const saved = (presets?.presets ?? []).filter((p) => p.name);
  const { view, available, hoverScrub, freeform } = panel ?? {};
  const free = view?.mode === 'freeform';
  const shown = view?.columns.map((c) => c.name) ?? [];
  const row = (label: string, checked: boolean, change: (on: boolean) => void) => (
    <FormControlLabel
      label={label}
      slotProps={{ typography: { fontSize: 12 } }}
      control={<Switch size="small" checked={checked} onChange={(_, on) => change(on)} />}
    />
  );
  return (
    <>
      <span ref={holder}>
        <Tool
          label="How files are shown"
          icon="material-symbols:grid-view-outline-rounded"
          onClick={() => setAnchor(holder.current!)}
        />
      </span>
      {anchor && view && (
        <Popover
          open
          anchorEl={anchor}
          onClose={() => setAnchor(undefined)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        >
          <Stack spacing={1.5} sx={{ p: 2, width: 280 }}>
            <Pick
              label="View"
              value={view.mode}
              choices={VIEWS}
              onChange={(mode) => set('project.view.set', { view: mode })}
            />
            {view.mode !== 'list' && (
              <Stack>
                <Typography variant="caption">Size</Typography>
                <Slider
                  size="small"
                  aria-label="Size of the pictures"
                  min={free ? 64 : 60}
                  max={free ? 320 : 300}
                  value={size ?? (free ? freeform!.cardSize : view.iconSize)}
                  onChange={(_, next) => setSize(next as number)}
                  onChangeCommitted={(_, next) => {
                    setSize(undefined);
                    if (free) set('project.freeform.options', { cardSize: next });
                    else set('project.view.set', { iconSize: next });
                  }}
                />
              </Stack>
            )}
            {view.mode === 'icon' && (
              <Pick
                label="Order"
                value={view.iconSort.column}
                choices={[['', 'As added'], ...(available ?? [])]}
                onChange={(column) =>
                  set('project.view.set', { iconSort: { column, descending: false } })
                }
              />
            )}
            {row('Run through files under the pointer', Boolean(hoverScrub), (on) =>
              set('project.view.set', { hoverScrub: on })
            )}
            {view.mode === 'list' && (
              <Stack role="group" aria-label="Columns" sx={{ maxHeight: 220, overflow: 'auto' }}>
                {available!.map((column) => (
                  <FormControlLabel
                    key={column}
                    label={column}
                    disabled={column === 'Name'}
                    slotProps={{ typography: { fontSize: 12 } }}
                    control={
                      <Checkbox
                        size="small"
                        sx={{ py: 0.25 }}
                        checked={shown.includes(column)}
                        onChange={(_, on) =>
                          set('project.columns.set', {
                            columns: on
                              ? [...view.columns, column]
                              : view.columns.filter((c) => c.name !== column),
                          })
                        }
                      />
                    }
                  />
                ))}
              </Stack>
            )}
            <Typography variant="caption" color="text.secondary">
              Saved views
            </Typography>
            {saved.map((p) => (
              <Stack key={p.slot} direction="row" alignItems="center">
                <Button
                  size="small"
                  color="inherit"
                  aria-pressed={panel!.currentPreset === p.slot}
                  onClick={() => set('project.viewPreset.restore', { slot: p.slot })}
                  sx={{ flex: 1, justifyContent: 'flex-start' }}
                >
                  {p.name}
                </Button>
                <Tool
                  label={`Delete the view ${p.name}`}
                  icon="material-symbols:close-rounded"
                  size={15}
                  onClick={() => set('project.viewPreset.delete', { slot: p.slot })}
                />
              </Stack>
            ))}
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                label="Name for this view"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                disabled={!name.trim() || saved.length >= 10}
                onClick={() => {
                  set('project.viewPreset.saveAs', { name: name.trim() });
                  setName('');
                }}
              >
                Save
              </Button>
            </Stack>
          </Stack>
        </Popover>
      )}
    </>
  );
}
