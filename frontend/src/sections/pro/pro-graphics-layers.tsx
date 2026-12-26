// The layers of a title, front first: choosing, naming, hiding, copying, ordering and aligning.
import type { ClipDetail } from './engine-types';
import type { Layer } from './pro-graphics-model';
import type { DragEvent } from 'react';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import ButtonBase from '@mui/material/ButtonBase';

import { Tool } from '../editor/editor-controls';
import { Group, perform } from './pro-fields';
import { Choose } from './pro-graphics-controls';
import { ask, group, notify, plain, refresh } from './engine';
import { errorText } from '../studio/studio-api';
import { dropPlace, clickLayers, deleteSteps, duplicateSteps } from './pro-graphics-model';

const DRAG = 'application/x-cutline-layer';
const ALIGN = [
  ['left', 'material-symbols:align-horizontal-left-rounded', 'Align left'],
  ['hcenter', 'material-symbols:align-horizontal-center-rounded', 'Centre across'],
  ['right', 'material-symbols:align-horizontal-right-rounded', 'Align right'],
  ['top', 'material-symbols:align-vertical-top-rounded', 'Align top'],
  ['vcenter', 'material-symbols:align-vertical-center-rounded', 'Centre down'],
  ['bottom', 'material-symbols:align-vertical-bottom-rounded', 'Align bottom'],
] as const;
const NUDGE = [
  ['material-symbols:chevron-left-rounded', 'Move left', -10, 0],
  ['material-symbols:arrow-upward-rounded', 'Move up', 0, -10],
  ['material-symbols:arrow-downward-rounded', 'Move down', 0, 10],
  ['material-symbols:chevron-right-rounded', 'Move right', 10, 0],
] as const;

async function duplicate(clip: number, layer: Layer) {
  try {
    const detail = await ask<ClipDetail>('clip', { clip });
    await group(
      'Duplicate layer',
      duplicateSteps(detail.clip, layer, detail.now[layer.effectIndex])
    );
  } catch (e) {
    notify(plain(errorText(e)), true);
    await refresh();
  }
}

export function Layers({
  clip,
  layers,
  selected,
}: {
  clip: number;
  layers: Layer[];
  /** Layer numbers, the one the picture shows first. */
  selected: number[];
}) {
  const [naming, setNaming] = useState<number>();
  const [over, setOver] = useState<number>();
  const [to, setTo] = useState('frame');
  const chosen = layers.find((l) => l.layer === selected[0]);
  const many = selected.length > 1;
  const choose = (next: number[]) => void perform('graphics.selectLayer', { clip, layers: next });
  const arrange = (layer: number, place: string | number) =>
    void perform('graphics.arrangeLayer', { clip, layer, to: place });
  const rename = (layer: Layer, name: string) => {
    setNaming(undefined);
    if (name.trim() && name !== layer.name)
      void perform('graphics.set', { clip, layer: layer.layer, props: { name: name.trim() } });
  };
  const drag = (layer: number) => ({
    draggable: naming !== layer,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG, String(layer));
      e.dataTransfer.effectAllowed = 'move';
    },
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      setOver(layer);
    },
    onDragLeave: () => setOver(undefined),
    onDrop: (e: DragEvent) => {
      setOver(undefined);
      const data = e.dataTransfer.getData(DRAG);
      if (!data) return;
      e.preventDefault();
      const place = dropPlace(Number(data), layer, layers.length);
      if (place !== undefined) arrange(Number(data), place);
    },
  });
  return (
    <Group title="Layers, front first">
      <span style={{ fontSize: 12 }}>
        Shift-click or Command-click chooses several. Drag to reorder, or hold Option and press the
        up or down arrow.
      </span>
      <Stack role="group" aria-label="Layers">
        {[...layers].reverse().map((l) => {
          const name = l.name || l.kind;
          return (
            <Stack
              key={l.layer}
              direction="row"
              alignItems="center"
              {...drag(l.layer)}
              sx={{ borderTop: 2, borderColor: over === l.layer ? 'primary.main' : 'transparent' }}
            >
              {naming === l.layer ? (
                <TextField
                  autoFocus
                  fullWidth
                  size="small"
                  defaultValue={name}
                  slotProps={{ htmlInput: { 'aria-label': `New name for ${name}` } }}
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => rename(l, e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') (e.target as HTMLElement).blur();
                    if (e.key === 'Escape') setNaming(undefined);
                  }}
                />
              ) : (
                <ButtonBase
                  translate="no"
                  aria-pressed={selected.includes(l.layer)}
                  onClick={(e) =>
                    choose(
                      clickLayers(selected, l.layer, {
                        shift: e.shiftKey,
                        meta: e.metaKey || e.ctrlKey,
                      })
                    )
                  }
                  onDoubleClick={() => setNaming(l.layer)}
                  onKeyDown={(e) => {
                    if (e.key === 'F2') setNaming(l.layer);
                    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))
                      arrange(l.layer, e.key === 'ArrowUp' ? 'forward' : 'backward');
                    else return;
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  sx={{
                    flex: 1,
                    justifyContent: 'flex-start',
                    px: 1,
                    py: 0.5,
                    fontSize: 13,
                    borderRadius: 1,
                    opacity: l.enabled ? 1 : 0.5,
                    bgcolor: selected.includes(l.layer) ? 'action.selected' : 'transparent',
                  }}
                >
                  {name}
                </ButtonBase>
              )}
              <Tool
                label={l.enabled ? `Hide ${name}` : `Show ${name}`}
                icon={
                  l.enabled
                    ? 'material-symbols:visibility-outline-rounded'
                    : 'material-symbols:visibility-off-outline-rounded'
                }
                onClick={() =>
                  void perform('graphics.set', {
                    clip,
                    layer: l.layer,
                    props: { enabled: !l.enabled },
                  })
                }
              />
            </Stack>
          );
        })}
      </Stack>
      {chosen && (
        <>
          <Stack direction="row" flexWrap="wrap">
            <Tool
              label="Rename layer"
              icon="material-symbols:edit-outline-rounded"
              onClick={() => setNaming(chosen.layer)}
            />
            <Tool
              label="Duplicate layer"
              icon="material-symbols:add-rounded"
              onClick={() => void duplicate(clip, chosen)}
            />
            <Tool
              label="Bring to front"
              icon="material-symbols:vertical-align-top-rounded"
              onClick={() => arrange(chosen.layer, 'front')}
            />
            <Tool
              label="Bring forward"
              icon="material-symbols:arrow-upward-rounded"
              onClick={() => arrange(chosen.layer, 'forward')}
            />
            <Tool
              label="Send backward"
              icon="material-symbols:arrow-downward-rounded"
              onClick={() => arrange(chosen.layer, 'backward')}
            />
            <Tool
              label="Send to back"
              icon="material-symbols:vertical-align-bottom-rounded"
              onClick={() => arrange(chosen.layer, 'back')}
            />
            <Tool
              label={many ? 'Delete the chosen layers' : 'Delete layer'}
              icon="material-symbols:delete-outline-rounded"
              onClick={() => void group('Delete layers', deleteSteps(clip, selected))}
            />
          </Stack>
          {many && (
            <Choose
              label="Align to"
              value={to}
              choices={[
                ['frame', 'To the picture'],
                ['group', 'As one group'],
                ['selection', 'To each other'],
              ]}
              onChange={setTo}
            />
          )}
          <Stack direction="row" flexWrap="wrap">
            {ALIGN.map(([align, icon, label]) => (
              <Tool
                key={align}
                label={label}
                icon={icon}
                onClick={() =>
                  void perform('graphics.align', {
                    clip,
                    layers: selected,
                    align,
                    to: many ? to : 'frame',
                  })
                }
              />
            ))}
          </Stack>
          {selected.length > 2 && (
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {(
                [
                  ['horizontal', false, 'Even centres across'],
                  ['vertical', false, 'Even centres down'],
                  ['horizontal', true, 'Even gaps across'],
                  ['vertical', true, 'Even gaps down'],
                ] as const
              ).map(([axis, space, label]) => (
                <Button
                  key={label}
                  size="small"
                  onClick={() =>
                    void perform('graphics.distribute', { clip, layers: selected, axis, space })
                  }
                >
                  {label}
                </Button>
              ))}
            </Stack>
          )}
          {many && (
            <Stack direction="row" alignItems="center">
              <span style={{ fontSize: 12 }}>Move the chosen together</span>
              {NUDGE.map(([icon, label, x, y]) => (
                <Tool
                  key={label}
                  label={label}
                  icon={icon}
                  onClick={() =>
                    void perform('graphics.moveLayers', {
                      clip,
                      layers: selected,
                      delta: [x, y],
                    })
                  }
                />
              ))}
            </Stack>
          )}
        </>
      )}
    </Group>
  );
}
