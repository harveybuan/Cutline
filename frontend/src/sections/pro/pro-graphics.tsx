// Titles and shapes: the layers of the selected graphic, their looks and the ready-made titles.
import type { Graphic } from './pro-graphics-model';

import './pro-graphics-actions';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

import { chosen as chosenClips } from './pro-values';
import { PanelBar } from '../editor/editor-controls';
import { Pin, Timing } from './pro-graphics-timing';
import { Layers } from './pro-graphics-layers';
import { Properties } from './pro-graphics-properties';
import { Templates } from './pro-graphics-templates';
import { TemplateSettings } from './pro-graphics-template-settings';
import { Group, perform, useQuery, innerTabs } from './pro-fields';
import { group, notify, plain, pickFiles, useEngine } from './engine';
import { errorText } from '../studio/studio-api';
import { sameLayer } from './pro-graphics-model';

const SHAPES = [
  ['text', 'Add text'],
  ['vertical', 'Add vertical text'],
  ['rectangle', 'Add rectangle'],
  ['ellipse', 'Add ellipse'],
  ['polygon', 'Add polygon'],
] as const;
const PICTURES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'mp4', 'mov', 'webm'];

export function GraphicsPanel() {
  const { sequence } = useEngine();
  const [tab, setTab] = useState(0);
  const selected = sequence?.selection[0];
  const graphic = useQuery<Graphic>('graphics.list', selected ? { clip: selected } : {});
  const picked = useQuery<{ graphic_layers?: number[] }>('state.inspect');
  const layers = graphic?.layers ?? [];
  const known = (picked?.graphic_layers ?? []).filter((n) => layers.some((l) => l.layer === n));
  const chosenLayers = known.length || !layers.length ? known : [layers[layers.length - 1].layer];
  const layer = layers.find((l) => l.layer === chosenLayers[0]);
  const clip = graphic?.clip;
  const others =
    clip && sequence && layer
      ? sameLayer(
          chosenClips(sequence).filter((c) => c.video),
          sequence.selection,
          clip,
          layer.layer
        )
      : [];
  const add = (shape: string) => {
    const into = clip ? { clip } : {};
    if (shape === 'text')
      // Without this the text would begin at the middle instead of having its middle there.
      void group('Add text', [
        { command: 'graphics.newText', input: into },
        { command: 'graphics.set', input: { props: { align: 'center' } } },
      ]);
    else if (shape === 'vertical') void perform('graphics.newText', { ...into, vertical: true });
    else void perform('graphics.newShape', { shape, ...into });
  };
  const addPicture = async () => {
    try {
      const [path] = await pickFiles(PICTURES);
      if (path) void perform('graphics.newFromFile', { path });
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  return (
    <Stack component="section" aria-label="Graphics" sx={{ height: 1, minHeight: 0 }}>
      <PanelBar icon="material-symbols:title-rounded" title="Graphics" />
      <Tabs
        value={tab}
        onChange={(_, next) => setTab(next)}
        aria-label="Title tools"
        sx={innerTabs}
      >
        <Tab label="Edit" />
        <Tab label="Templates" />
      </Tabs>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', py: 1.5 }}>
        {tab === 1 ? (
          <Templates clip={clip} layers={layers} />
        ) : (
          <>
            <Stack direction="row" flexWrap="wrap" gap={1} sx={{ px: 2, pb: 2 }}>
              {SHAPES.map(([shape, label]) => (
                <Button key={shape} size="small" variant="outlined" onClick={() => add(shape)}>
                  {label}
                </Button>
              ))}
              <Button size="small" variant="outlined" onClick={() => void addPicture()}>
                Add a picture file
              </Button>
            </Stack>
            {!layer && (
              <Typography variant="caption" color="text.secondary" sx={{ px: 2 }}>
                Select a graphic on the timeline, or add one.
              </Typography>
            )}
            {layer && clip && (
              <>
                <TemplateSettings clip={clip} />
                <Layers clip={clip} layers={layers} selected={chosenLayers} />
                <Properties
                  key={`${clip}:${layer.layer}`}
                  clip={clip}
                  layer={layer}
                  others={others}
                />
                <Pin clip={clip} layer={layer} layers={layers} />
                <Timing graphic={graphic!} />
                <Group title="Whole title">
                  <Stack direction="row" flexWrap="wrap" gap={1}>
                    <Button
                      size="small"
                      onClick={() =>
                        void perform('graphics.resetAllParameters', { clip, layers: chosenLayers })
                      }
                    >
                      Reset the chosen layers
                    </Button>
                    <Button
                      size="small"
                      onClick={() => void perform('graphics.resetDuration', { clip })}
                    >
                      Reset length
                    </Button>
                  </Stack>
                </Group>
              </>
            )}
          </>
        )}
      </Box>
    </Stack>
  );
}
