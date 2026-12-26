// How a layer is painted: fill, two outlines, background and shadow.
import type { Set, Now } from './pro-graphics-properties';

import { Group, Colour } from './pro-fields';
import { hex, bool, number } from './pro-graphics-model';
import { Slide, Paint, Choose } from './pro-graphics-controls';

export function Looks({ now, set }: { now: Now; set: Set }) {
  const slide = (name: string, label: string, key: string, min: number, max: number) => (
    <Slide
      label={label === name ? label : `${name} ${label}`}
      min={min}
      max={max}
      value={number(now[key]) ?? 0}
      onChange={(value, begin) => set({ [key]: value }, begin)}
    />
  );
  const paint = (label: string, key: string) => (
    <Paint
      label={label}
      on={bool(now[key])}
      colour={hex(now[`${key}_color`])}
      onSwitch={(on) => set({ [key]: on })}
      onColour={(v) => set({ [`${key}_color`]: v })}
    />
  );
  const gradient = number(now.fill_kind) === 1;
  const stroke = (label: string, key: string) => (
    <>
      {paint(label, key)}
      {bool(now[key]) && (
        <>
          {slide(label, 'width', `${key}_width`, 0, 60)}
          <Choose
            label={`Where ${label.toLowerCase()} is drawn`}
            value={String(number(now[`${key}_type`]) ?? 0)}
            choices={[
              ['0', 'Outside'],
              ['1', 'Centre'],
              ['2', 'Inside'],
            ]}
            onChange={(v) => set({ [`${key}_type`]: Number(v) })}
          />
        </>
      )}
    </>
  );
  return (
    <Group title="Look">
      {paint('Fill', 'fill')}
      {bool(now.fill) && (
        <Choose
          label="Kind of fill"
          value={String(number(now.fill_kind) ?? 0)}
          choices={[
            ['0', 'One colour'],
            ['1', 'Gradient'],
          ]}
          onChange={(v) => set({ fill_kind: Number(v) })}
        />
      )}
      {bool(now.fill) && gradient && (
        <>
          <Colour
            label="Gradient from"
            value={hex(now.gradient_start)}
            onCommit={(gradient_start) => set({ gradient_start })}
          />
          <Colour
            label="Gradient to"
            value={hex(now.gradient_end)}
            onCommit={(gradient_end) => set({ gradient_end })}
          />
          {slide('Gradient', 'angle', 'gradient_angle', -180, 180)}
          {slide('Gradient', 'position', 'gradient_offset', -100, 100)}
        </>
      )}
      {stroke('Outline', 'stroke')}
      {stroke('Second outline', 'stroke2')}
      {paint('Background', 'background')}
      {bool(now.background) && (
        <>
          {slide('Background', 'opacity', 'background_opacity', 0, 100)}
          {slide('Background', 'padding', 'background_size', 0, 200)}
          {slide('Background', 'corners', 'background_radius', 0, 100)}
        </>
      )}
      {paint('Shadow', 'shadow')}
      {bool(now.shadow) && (
        <>
          {slide('Shadow', 'opacity', 'shadow_opacity', 0, 100)}
          {slide('Shadow', 'angle', 'shadow_angle', -180, 180)}
          {slide('Shadow', 'distance', 'shadow_distance', 0, 100)}
          {slide('Shadow', 'size', 'shadow_size', 0, 100)}
          {slide('Shadow', 'blur', 'shadow_blur', 0, 100)}
        </>
      )}
    </Group>
  );
}
