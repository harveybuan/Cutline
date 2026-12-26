// The look of a caption track, styles saved by name, and copying the look to another track.
import type { CaptionStyle, CaptionTrack } from './pro-text-model';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';

import { Pick, Entry, Group, Colour, perform, useQuery } from './pro-fields';
import { Figure, Check, Box } from './pro-graphics-controls';

function Presets({ track }: { track: CaptionTrack }) {
  const [again, setAgain] = useState(0);
  const presets =
    useQuery<{ presets: { name: string }[] }>('captions.stylePreset.list', {}, again)?.presets ??
    [];
  const [chosen, setChosen] = useState('');
  const [name, setName] = useState('');
  const picked = presets.some((p) => p.name === chosen) ? chosen : '';
  const run = async (command: string, input: Record<string, unknown>) => {
    if ((await perform(command, input)) !== undefined) setAgain((n) => n + 1);
  };
  return (
    <Group title="Saved styles">
      <Pick
        label="Saved style"
        value={picked}
        disabled={!presets.length}
        choices={[
          ['', presets.length ? 'Choose a style' : 'None saved yet'],
          ...presets.map((p): [string, string] => [p.name, p.name]),
        ]}
        onChange={setChosen}
      />
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button
          size="small"
          variant="outlined"
          disabled={!picked}
          onClick={() =>
            void perform('captions.stylePreset.apply', { name: picked, track: track.id })
          }
        >
          Use on this track
        </Button>
        <Button
          size="small"
          disabled={!picked}
          onClick={() => void run('captions.stylePreset.delete', { name: picked })}
        >
          Delete saved style
        </Button>
      </Stack>
      <Box label="Name for this track’s style" value={name} onChange={setName} />
      <Button
        size="small"
        disabled={!name.trim()}
        onClick={() => {
          void run('captions.stylePreset.save', { name: name.trim(), track: track.id });
          setChosen(name.trim());
          setName('');
        }}
      >
        Save style
      </Button>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button
          size="small"
          onClick={() => void perform('captions.copyStyle', { track: track.id })}
        >
          Copy track style
        </Button>
        <Button
          size="small"
          onClick={() => void perform('captions.pasteStyle', { track: track.id })}
        >
          Paste track style
        </Button>
      </Stack>
    </Group>
  );
}

export function StylePanel({ track }: { track: CaptionTrack }) {
  const fonts = useQuery<{ family: string; styles: string[] }[]>('fonts.list') ?? [];
  const { style } = track;
  const set = (change: Partial<CaptionStyle> | { reset: true }) =>
    void perform('captions.setStyle', { track: track.id, ...change });
  // Keep how see-through a colour is when its hue changes.
  const tint = (old: string, next: string) => next + old.slice(7);
  const styles = fonts.find((f) => f.family === style.font)?.styles ?? [style.fontStyle];
  return (
    <>
      <Group title="Style">
        <Pick
          label="Font"
          value={style.font}
          choices={[...new Set([style.font, ...fonts.map((f) => f.family)])]}
          onChange={(font) => set({ font })}
        />
        <Pick
          label="Font style"
          value={style.fontStyle}
          choices={[...new Set([style.fontStyle, ...styles])]}
          onChange={(fontStyle) => set({ fontStyle })}
        />
        <Figure label="Size" min={1} value={style.size} onCommit={(size) => set({ size })} />
        <Figure
          label="Line spacing"
          min={0.5}
          max={4}
          value={style.lineSpacing}
          onCommit={(lineSpacing) => set({ lineSpacing })}
        />
        <Colour
          label="Text colour"
          value={style.color}
          onCommit={(v) => set({ color: tint(style.color, v) })}
        />
        <Check
          label="Background"
          checked={style.background}
          onChange={(background) => set({ background })}
        />
        <Colour
          label="Background colour"
          value={style.backgroundColor}
          onCommit={(v) => set({ backgroundColor: tint(style.backgroundColor, v) })}
        />
        <Figure
          label="Outline width"
          min={0}
          value={style.outline}
          onCommit={(outline) => set({ outline })}
        />
        <Colour
          label="Outline colour"
          value={style.outlineColor}
          onCommit={(v) => set({ outlineColor: tint(style.outlineColor, v) })}
        />
        <Pick
          label="Position"
          value={style.anchor}
          choices={[
            ['top', 'Top'],
            ['middle', 'Middle'],
            ['bottom', 'Bottom'],
          ]}
          onChange={(anchor) => set({ anchor })}
        />
        <Pick
          label="Alignment"
          value={style.align}
          choices={[
            ['left', 'Left'],
            ['center', 'Centre'],
            ['right', 'Right'],
          ]}
          onChange={(align) => set({ align })}
        />
        <Entry
          number
          label="Edge margin, percent"
          value={String(Math.round(style.margin * 100))}
          onCommit={(v) => v.trim() && set({ margin: Math.min(45, Math.max(0, +v)) / 100 })}
        />
        <Button size="small" onClick={() => set({ reset: true })}>
          Back to the first style
        </Button>
      </Group>
      <Presets track={track} />
    </>
  );
}
