// The chosen layer: its words or shape, and where it is.
import type { Value as Held } from './engine-types';
import type { Layer } from './pro-graphics-model';

import { useState } from 'react';

import Stack from '@mui/material/Stack';

import { useClip } from './engine';
import { Looks } from './pro-graphics-looks';
import { CharStyle } from './pro-graphics-style';
import { Pick, Entry, Group, perform, useQuery } from './pro-fields';
import { bool, text, point, number } from './pro-graphics-model';
import { Slide, Figure, Check, Choose } from './pro-graphics-controls';

export type Set = (props: Record<string, unknown>, begin?: boolean) => void;
export type Now = Record<string, Held>;
export type Font = { family: string; styles: string[] };

const ALIGNS: [string, string][] = [
  ['left', 'Left'],
  ['center', 'Centre'],
  ['right', 'Right'],
  ['justify', 'Justify'],
];
const SHAPES = ['rectangle', 'ellipse', 'polygon', 'path'];

function Words({ clip, layer, now, set }: { clip: number; layer: Layer; now: Now; set: Set }) {
  const fonts = useQuery<Font[]>('fonts.list') ?? [];
  const family = text(now.font) ?? '';
  const style = text(now.font_style) ?? '';
  const styles = fonts.find((f) => f.family === family)?.styles ?? [];
  const vertical = bool(now.vertical);
  const slide = (label: string, key: string, min: number, max: number) => (
    <Slide
      label={label}
      min={min}
      max={max}
      value={number(now[key]) ?? 0}
      onChange={(value, begin) => set({ [key]: value }, begin)}
    />
  );
  const check = (label: string, key: string) => (
    <Check label={label} checked={bool(now[key])} onChange={(on) => set({ [key]: on })} />
  );
  const content = text(now.text) ?? layer.text ?? '';
  return (
    <>
      <Group title="Text">
        <Entry
          multiline
          label="Content"
          value={content}
          onCommit={(next) =>
            void perform('graphics.setText', { clip, layer: layer.layer, text: next })
          }
        />
        {!vertical && (
          <Choose
            label="Kind of text"
            value={layer.textType ?? 'point'}
            choices={[
              ['point', 'One line'],
              ['paragraph', 'Text box'],
            ]}
            onChange={(type) =>
              void perform('graphics.setTextType', { clip, layer: layer.layer, type })
            }
          />
        )}
        {layer.textType === 'paragraph' && (
          <Stack direction="row" spacing={1}>
            <Figure
              label="Box width"
              min={1}
              value={number(now.box_width) ?? 0}
              onCommit={(box_width) => set({ box_width })}
            />
            <Figure
              label="Box height"
              min={0}
              value={number(now.box_height) ?? 0}
              onCommit={(box_height) => set({ box_height })}
            />
          </Stack>
        )}
        {layer.overflow && <span role="status">Some words do not fit. Make the box larger.</span>}
        <Pick
          label="Font"
          value={family}
          choices={[...new Set([family, ...fonts.map((f) => f.family)])]}
          onChange={(font) => set({ font })}
        />
        <Pick
          label="Font style"
          value={style}
          choices={[...new Set([style, ...styles])]}
          onChange={(font_style) => set({ font_style })}
        />
        <Choose
          label="Alignment"
          value={ALIGNS[number(now.align) ?? 0]?.[0] ?? 'left'}
          choices={ALIGNS}
          onChange={(align) => set({ align })}
        />
        {slide('Size', 'size', 1, 400)}
        {slide('Letter spacing', 'tracking', -200, 1000)}
        {slide('Line spacing', 'leading', -200, 400)}
        {slide('Baseline shift', 'baseline_shift', -200, 200)}
        <Choose
          label="Capitals"
          value={String(number(now.caps) ?? 0)}
          choices={[
            ['0', 'As typed'],
            ['1', 'All capitals'],
            ['2', 'Small capitals'],
          ]}
          onChange={(caps) => set({ caps: Number(caps) })}
        />
        <Stack direction="row" flexWrap="wrap">
          {check('Bold', 'faux_bold')}
          {check('Italic', 'faux_italic')}
          {check('Underline', 'underline')}
          {check('Strike through', 'strikethrough')}
          {check('Close letter pairs', 'kerning')}
          {check('Joined letters', 'ligatures')}
          {check('Top to bottom', 'vertical')}
        </Stack>
      </Group>
      <CharStyle clip={clip} layer={layer} content={content} now={now} fonts={fonts} />
    </>
  );
}

function Shape({ now, set }: { now: Now; set: Set }) {
  const shape = SHAPES[number(now.shape) ?? 0];
  const [width, height] = point(now.size);
  return (
    <Group title="Shape">
      <Pick
        label="Shape"
        value={shape}
        // A free shape has its own points and cannot become one of the others and back.
        choices={shape === 'path' ? [['path', 'Free shape']] : SHAPES.slice(0, 3)}
        onChange={(next) => set({ shape: next })}
      />
      {shape !== 'path' && (
        <Stack direction="row" spacing={1}>
          <Figure
            label="Width"
            min={1}
            value={width}
            onCommit={(w) => set({ size: [w, height] })}
          />
          <Figure
            label="Height"
            min={1}
            value={height}
            onCommit={(h) => set({ size: [width, h] })}
          />
        </Stack>
      )}
      {shape === 'rectangle' && (
        <Slide
          label="Round corners"
          min={0}
          max={Math.max(1, Math.round(Math.min(width, height) / 2))}
          value={number(now.corner_radius) ?? 0}
          onChange={(corner_radius, begin) => set({ corner_radius }, begin)}
        />
      )}
      {shape === 'polygon' && (
        <Slide
          label="Sides"
          min={3}
          max={20}
          step={1}
          value={number(now.sides) ?? 6}
          onChange={(sides, begin) => set({ sides }, begin)}
        />
      )}
    </Group>
  );
}

function Place({ now, set }: { now: Now; set: Set }) {
  const [x, y] = point(now.position);
  const [ax, ay] = point(now.anchor);
  const even = bool(now.uniform_scale);
  const slide = (label: string, key: string, min: number, max: number) => (
    <Slide
      label={label}
      min={min}
      max={max}
      value={number(now[key]) ?? 0}
      onChange={(value, begin) => set({ [key]: value }, begin)}
    />
  );
  return (
    <Group title="Place">
      <Stack direction="row" spacing={1}>
        <Figure label="Across" value={x} onCommit={(v) => set({ position: [v, y] })} />
        <Figure label="Down" value={y} onCommit={(v) => set({ position: [x, v] })} />
      </Stack>
      <Stack direction="row" spacing={1}>
        <Figure label="Anchor across" value={ax} onCommit={(v) => set({ anchor: [v, ay] })} />
        <Figure label="Anchor down" value={ay} onCommit={(v) => set({ anchor: [ax, v] })} />
      </Stack>
      {slide(even ? 'Scale' : 'Scale height', 'scale', 0, 400)}
      {!even && slide('Scale width', 'scale_width', 0, 400)}
      <Check
        label="Keep width and height together"
        checked={even}
        onChange={(uniform_scale) => set({ uniform_scale })}
      />
      {slide('Rotation', 'rotation', -180, 180)}
      {slide('Opacity', 'opacity', 0, 100)}
    </Group>
  );
}

export function Properties({
  clip,
  layer,
  others,
}: {
  clip: number;
  layer: Layer;
  /** All the graphic clips a change goes to. Empty for only this one. */
  others: number[];
}) {
  const detail = useClip(clip);
  const [all, setAll] = useState(true);
  const now = detail?.clip.id === clip ? (detail.now[layer.effectIndex] as Now) : undefined;
  if (!now) return null;
  const set: Set = (props, begin) =>
    void perform('graphics.set', {
      ...(all && others.length ? { clips: others } : { clip }),
      layer: layer.layer,
      props,
      ...(begin !== undefined && { merge: true, begin }),
    });
  return (
    <>
      {others.length > 0 && (
        <Stack sx={{ px: 2 }}>
          <Check
            label={`Change all ${others.length} selected titles`}
            checked={all}
            onChange={setAll}
          />
        </Stack>
      )}
      {layer.kind === 'text' ? (
        <Words clip={clip} layer={layer} now={now} set={set} />
      ) : (
        <Shape now={now} set={set} />
      )}
      <Looks now={now} set={set} />
      <Place now={now} set={set} />
    </>
  );
}
