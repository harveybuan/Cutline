// Rolling and crawling, an intro and outro that keep their length, and pinning.
import type { Graphic, Layer } from './pro-graphics-model';

import Stack from '@mui/material/Stack';

import { seconds } from './engine-types';
import { Pick, Group, perform } from './pro-fields';
import { Figure, Check } from './pro-graphics-controls';

const EDGES = ['left', 'top', 'right', 'bottom'] as const;

export function Timing({ graphic }: { graphic: Graphic }) {
  const { clip } = graphic;
  const roll = graphic.graphic?.roll;
  const mode = roll?.mode && roll.mode !== 'Off' ? roll.mode : 'off';
  const set = (change: Record<string, unknown>) =>
    void perform('graphics.setRoll', { clip, ...change });
  const time = (label: string, key: 'preroll' | 'easeIn' | 'easeOut' | 'postroll') => (
    <Figure
      label={label}
      min={0}
      value={seconds(roll?.[key] ?? 0)}
      onCommit={(v) => set({ [`${key}Seconds`]: v })}
    />
  );
  const keep = (label: string, key: 'intro' | 'outro') => (
    <Figure
      label={label}
      min={0}
      value={seconds(graphic.graphic?.[key] ?? 0)}
      onCommit={(v) => void perform('graphics.setResponsiveTime', { clip, [`${key}Seconds`]: v })}
    />
  );
  return (
    <>
      <Group title="Rolling and crawling">
        <Pick
          label="The whole title moves"
          value={mode.toLowerCase() === 'off' ? 'off' : mode}
          choices={[
            ['off', 'Not at all'],
            ['roll', 'Up, like end credits'],
            ['crawlLeft', 'Across to the left'],
            ['crawlRight', 'Across to the right'],
          ]}
          onChange={(next) => set({ mode: next })}
        />
        {mode !== 'off' && (
          <>
            <Check
              label="Start outside the picture"
              checked={roll?.startOffScreen ?? false}
              onChange={(startOffScreen) => set({ startOffScreen })}
            />
            <Check
              label="End outside the picture"
              checked={roll?.endOffScreen ?? false}
              onChange={(endOffScreen) => set({ endOffScreen })}
            />
            <Stack direction="row" spacing={1}>
              {time('Wait first, seconds', 'preroll')}
              {time('Speed up, seconds', 'easeIn')}
            </Stack>
            <Stack direction="row" spacing={1}>
              {time('Slow down, seconds', 'easeOut')}
              {time('Wait last, seconds', 'postroll')}
            </Stack>
          </>
        )}
      </Group>
      <Group title="Intro and outro">
        <span style={{ fontSize: 12 }}>
          Animation in these parts keeps its speed when you trim or stretch the title.
        </span>
        <Stack direction="row" spacing={1}>
          {keep('Intro, seconds', 'intro')}
          {keep('Outro, seconds', 'outro')}
        </Stack>
      </Group>
    </>
  );
}

export function Pin({ clip, layer, layers }: { clip: number; layer: Layer; layers: Layer[] }) {
  const pin = layer.pin;
  const to = !pin
    ? 'none'
    : pin.to === 'frame'
      ? 'frame'
      : String(layers.find((l) => l.uid === (pin.to as { layer: number }).layer)?.layer ?? 'none');
  const edges = pin ? EDGES.filter((e) => pin[e]) : [...EDGES];
  const send = (target: string, chosen: readonly string[]) =>
    void perform('graphics.pin', {
      clip,
      layer: layer.layer,
      to: target === 'none' || target === 'frame' ? target : Number(target),
      ...(target !== 'none' && { edges: chosen }),
    });
  return (
    <Group title="Pin">
      <Pick
        label="Keep this layer pinned to"
        value={to}
        choices={[
          ['none', 'Nothing'],
          ['frame', 'The picture'],
          ...layers
            .filter((l) => l.layer !== layer.layer)
            .map((l): [string, string] => [String(l.layer), l.name || l.kind]),
        ]}
        onChange={(target) => send(target, edges)}
      />
      {to !== 'none' && (
        <Stack direction="row" flexWrap="wrap">
          {EDGES.map((edge) => (
            <Check
              key={edge}
              label={`${edge[0].toUpperCase()}${edge.slice(1)} edge`}
              checked={edges.includes(edge)}
              // A pin holds at least one edge.
              disabled={edges.length === 1 && edges[0] === edge}
              onChange={(on) =>
                send(
                  to,
                  EDGES.filter((e) => (e === edge ? on : edges.includes(e)))
                )
              }
            />
          ))}
        </Stack>
      )}
    </Group>
  );
}
