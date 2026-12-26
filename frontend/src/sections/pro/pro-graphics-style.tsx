// A style of its own for some characters of a text.
import type { Layer } from './pro-graphics-model';
import type { Now, Font } from './pro-graphics-properties';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';

import { Pick, Group, Colour, perform } from './pro-fields';
import { Figure, Check, Choose } from './pro-graphics-controls';
import { hex, bool, text, hexOf, runAt, number, chosenPart } from './pro-graphics-model';

export function CharStyle({
  clip,
  layer,
  content,
  now,
  fonts,
}: {
  clip: number;
  layer: Layer;
  content: string;
  now: Now;
  fonts: Font[];
}) {
  const [part, setPart] = useState<{ start: number; end: number }>();
  const run = part ? runAt(layer.styles, part.start) : undefined;
  /** What the first chosen character has: its own, or else the layer's. */
  const held = <T,>(key: string, other: T) => (run?.[key] as T | undefined) ?? other;
  const colour = (key: string, other: string) => (run?.[key] ? hexOf(run[key] as number[]) : other);
  const set = (style: Record<string, unknown>) =>
    void perform('graphics.setCharStyle', { clip, layer: layer.layer, ...part, style });
  const family = held('font', text(now.font) ?? '');
  const fontStyle = held('fontStyle', text(now.font_style) ?? '');
  const styles = fonts.find((f) => f.family === family)?.styles ?? [];
  const check = (label: string, key: string, from: string, other: boolean) => (
    <Check label={label} checked={held(from, other)} onChange={(on) => set({ [key]: on })} />
  );
  const stroke = (label: string, key: string, layerKey: string) => {
    const on = held(key, bool(now[layerKey]));
    return (
      <>
        {check(label, key, key, bool(now[layerKey]))}
        {on && (
          <>
            <Colour
              label={`${label} colour`}
              name={`${label} colour of the chosen characters`}
              value={colour(`${key}Color`, hex(now[`${layerKey}_color`]))}
              onCommit={(v) => set({ [`${key}Color`]: v })}
            />
            <Figure
              label={`${label} width`}
              min={0}
              max={1000}
              value={held(`${key}Width`, number(now[`${layerKey}_width`]) ?? 0)}
              onCommit={(v) => set({ [`${key}Width`]: v })}
            />
            <Pick
              label={`${label} drawn`}
              value={String(held(`${key}Type`, number(now[`${layerKey}_type`]) ?? 0))}
              choices={[
                ['0', 'Outside'],
                ['1', 'Centre'],
                ['2', 'Inside'],
              ]}
              onChange={(v) => set({ [`${key}Type`]: ['outer', 'center', 'inner'][Number(v)] })}
            />
          </>
        )}
      </>
    );
  };
  return (
    <Group title="Part of the text">
      <TextField
        multiline
        fullWidth
        size="small"
        label="Select characters here"
        value={content}
        slotProps={{ htmlInput: { readOnly: true } }}
        onSelect={(event) => {
          const el = event.target as HTMLTextAreaElement;
          setPart(chosenPart(content, el.selectionStart, el.selectionEnd));
        }}
      />
      {part && (
        <>
          <Pick
            label="Font of the part"
            value={family}
            choices={[...new Set([family, ...fonts.map((f) => f.family)])]}
            onChange={(font) => set({ font })}
          />
          <Pick
            label="Font style of the part"
            value={fontStyle}
            choices={[...new Set([fontStyle, ...styles])]}
            onChange={(v) => set({ fontStyle: v })}
          />
          <Stack direction="row" spacing={1}>
            <Figure
              label="Size of the part"
              min={1}
              value={held('size', number(now.size) ?? 0)}
              onCommit={(size) => set({ size })}
            />
            <Figure
              label="Letter spacing"
              value={held('tracking', number(now.tracking) ?? 0)}
              onCommit={(tracking) => set({ tracking })}
            />
            <Figure
              label="Baseline shift"
              value={held('baselineShift', number(now.baseline_shift) ?? 0)}
              onCommit={(baselineShift) => set({ baselineShift })}
            />
          </Stack>
          <Colour
            label="Colour of the part"
            value={colour('fill', hex(now.fill_color))}
            onCommit={(color) => set({ color })}
          />
          <Choose
            label="Capitals of the part"
            value={String(held('caps', number(now.caps) ?? 0))}
            choices={[
              ['0', 'As typed'],
              ['1', 'All capitals'],
              ['2', 'Small capitals'],
            ]}
            onChange={(v) => set({ caps: ['normal', 'all caps', 'small caps'][Number(v)] })}
          />
          <Stack direction="row" flexWrap="wrap">
            {check('Bold', 'bold', 'fauxBold', bool(now.faux_bold))}
            {check('Italic', 'italic', 'fauxItalic', bool(now.faux_italic))}
            {check('Underline', 'underline', 'underline', bool(now.underline))}
            {check('Strike through', 'strikethrough', 'strikethrough', bool(now.strikethrough))}
          </Stack>
          {stroke('Outline', 'stroke', 'stroke')}
          {stroke('Second outline', 'stroke2', 'stroke2')}
          <Button
            size="small"
            onClick={() =>
              void perform('graphics.setCharStyle', {
                clip,
                layer: layer.layer,
                ...part,
                clear: true,
              })
            }
          >
            Remove the style of this part
          </Button>
        </>
      )}
    </Group>
  );
}
