// One control for each kind of effect setting. They show what the engine says and report what
// the user chose; the panels turn that into commands.
import type { ReactNode, PointerEvent, KeyboardEvent } from 'react';
import type { Value as Held, ParamInfo } from './engine-types';

import { useRef, useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Select from '@mui/material/Select';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import MenuItem from '@mui/material/MenuItem';
import InputBase from '@mui/material/InputBase';
import Typography from '@mui/material/Typography';

import { Swatches } from './pro-palette';
import { pickColour } from './pro-viewer';
import { Value, Tool } from '../editor/editor-controls';
import { CurveEditor } from './pro-curve';
import { hex, range, point, latest, number } from './pro-values';

/** Marks a change that belongs to a drag, so one press is one undo step. */
export type Gesture = { merge: true; begin: boolean };
export type SetValue = (value: unknown, gesture?: Gesture) => Promise<unknown>;

/**
 * What a control being dragged shows and sends. With `live` off the engine hears only where the
 * drag ended, for commands that cannot merge steps.
 */
export function useDrag<T>(onSet: (value: T, gesture?: Gesture) => Promise<unknown>, live = true) {
  const [send] = useState(latest);
  const [held, setHeld] = useState<T>();
  const pressed = useRef(false);
  const sent = useRef<Promise<unknown>>(undefined);
  // A key press changes and releases in one go, before the next render.
  const last = useRef<T>(undefined);
  const change = (value: T) => {
    setHeld(value);
    last.current = value;
    const begin = !pressed.current;
    pressed.current = true;
    if (live) sent.current = send((first) => onSet(value, { merge: true, begin: first }), begin);
  };
  const release = () => {
    if (!pressed.current) return;
    pressed.current = false;
    const value = last.current;
    if (!live && value !== undefined) sent.current = send(() => onSet(value));
    void Promise.resolve(sent.current).then(() => !pressed.current && setHeld(undefined));
  };
  return { held, change, release };
}

export function Hint({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>
      {children}
    </Typography>
  );
}

export const panel = { height: 1, minHeight: 0, overflow: 'auto' } as const;
export const small = { height: 28, fontSize: 12, bgcolor: 'background.default' } as const;

export function Pick({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: string | number;
  options: readonly (readonly [string | number, string])[];
  onPick: (value: string) => void;
}) {
  return (
    <Select
      size="small"
      displayEmpty
      fullWidth
      value={String(value)}
      inputProps={{ 'aria-label': label }}
      onChange={(e) => onPick(e.target.value)}
      sx={small}
    >
      {options.map(([id, name]) => (
        <MenuItem key={id} value={String(id)} sx={{ fontSize: 12 }}>
          {name}
        </MenuItem>
      ))}
    </Select>
  );
}

export function Range({
  label,
  value,
  min,
  max,
  step,
  unit,
  hard,
  live,
  onSet,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  /** Limits for typed values, when wider than the slider's. */
  hard?: { min?: number; max?: number };
  live?: boolean;
  onSet: SetValue;
}) {
  const drag = useDrag<number>(onSet, live);
  const shown = drag.held ?? value;
  return (
    <Stack direction="row" alignItems="center" spacing={1.5}>
      <Slider
        size="small"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={shown}
        onChange={(_, next) => drag.change(next as number)}
        onChangeCommitted={drag.release}
        sx={{ flex: 1, minWidth: 30, '& .MuiSlider-thumb': { width: 11, height: 11 } }}
      />
      <Box sx={{ width: 82, flexShrink: 0 }}>
        <Value
          label={label + ' value'}
          value={shown}
          min={hard?.min ?? -Infinity}
          max={hard?.max ?? Infinity}
          step={step}
          unit={unit || undefined}
          onCommit={(next) => void onSet(next)}
        />
      </Box>
    </Stack>
  );
}

/** Text that is sent when the user is done with it. */
export function TextBox({
  label,
  value,
  onCommit,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <InputBase
      fullWidth
      placeholder={placeholder}
      value={draft ?? value}
      inputProps={{ 'aria-label': label }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== undefined && draft !== value) onCommit(draft);
        setDraft(undefined);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(undefined);
      }}
      sx={{ ...small, px: 1, borderRadius: 1, border: '1px solid', borderColor: 'divider' }}
    />
  );
}

function Colour({ label, value, live, onSet }: ColourProps) {
  const drag = useDrag<string>(onSet, live);
  const shown = drag.held ?? value;
  return (
    <Stack direction="row" alignItems="center" spacing={1}>
      <Box
        component="input"
        type="color"
        aria-label={label}
        value={shown.slice(0, 7)}
        // Keep the see-through part, which the picker cannot show.
        onChange={(e: { target: HTMLInputElement }) => drag.change(e.target.value + value.slice(7))}
        onBlur={drag.release}
        sx={{ width: 44, height: 26, p: 0, border: 0, bgcolor: 'transparent', cursor: 'pointer' }}
      />
      <Typography variant="caption" color="text.secondary">
        {shown}
      </Typography>
      <Swatches label={label} onPick={(color) => void onSet(color + value.slice(7))} />
      <Tool
        label={`Take ${label} from the picture`}
        icon="material-symbols:colorize-rounded"
        onClick={() => void pickColour().then((taken) => taken && onSet(taken + value.slice(7)))}
      />
    </Stack>
  );
}
type ColourProps = { label: string; value: string; live?: boolean; onSet: SetValue };

// Red sits at the right and hues run anticlockwise, as the engine reads the offsets.
const hues = 'conic-gradient(from 90deg, #f44, #f4f, #44f, #4ff, #4f4, #ff4, #f44)';

export function Wheel({
  label,
  value,
  onSet,
  size = 96,
}: {
  label: string;
  value: [number, number];
  onSet: SetValue;
  size?: number;
}) {
  const drag = useDrag<[number, number]>(onSet);
  const [x, y] = drag.held ?? value;
  const at = (e: PointerEvent<HTMLElement>): [number, number] => {
    const box = e.currentTarget.getBoundingClientRect();
    const dx = ((e.clientX - box.left) / box.width) * 2 - 1;
    const dy = 1 - ((e.clientY - box.top) / box.height) * 2;
    const far = Math.max(1, Math.hypot(dx, dy));
    return [dx / far, dy / far];
  };
  const keys = (e: KeyboardEvent) => {
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-0.02, 0],
      ArrowRight: [0.02, 0],
      ArrowUp: [0, 0.02],
      ArrowDown: [0, -0.02],
    };
    const by = move[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    void onSet([x + by[0], y + by[1]]);
  };
  return (
    <Box
      role="slider"
      tabIndex={0}
      aria-label={label + ' colour wheel'}
      aria-valuenow={Math.round(Math.hypot(x, y) * 100)}
      aria-valuetext={`x ${x.toFixed(2)}, y ${y.toFixed(2)}`}
      title="Drag to tint. Double-click to reset."
      onPointerDown={(e: PointerEvent<HTMLElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.change(at(e));
      }}
      onPointerMove={(e: PointerEvent<HTMLElement>) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) drag.change(at(e));
      }}
      onPointerUp={drag.release}
      onPointerCancel={drag.release}
      onDoubleClick={() => void onSet([0, 0])}
      onKeyDown={keys}
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        position: 'relative',
        borderRadius: '50%',
        cursor: 'crosshair',
        touchAction: 'none',
        background: `radial-gradient(circle, #1C2026 30%, rgba(28 32 38 / 0.2) 75%), ${hues}`,
        '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
      }}
    >
      <Box
        sx={{
          position: 'absolute',
          left: `${(x + 1) * 50}%`,
          top: `${(1 - y) * 50}%`,
          width: 9,
          height: 9,
          m: '-5px',
          borderRadius: '50%',
          border: '2px solid #fff',
          pointerEvents: 'none',
        }}
      />
    </Box>
  );
}

/** The control for one setting. `value` is what the engine says it is now. */
export function ParamControl({
  info,
  value,
  label = info.label,
  live,
  onSet,
}: {
  info: ParamInfo;
  value?: Held;
  label?: string;
  live?: boolean;
  onSet: SetValue;
}) {
  const held = value ?? info.default;
  if (info.type === 'bool')
    return (
      <Switch
        size="small"
        checked={'Bool' in held && held.Bool}
        sx={{ ml: '-7px' }}
        slotProps={{ input: { 'aria-label': label } }}
        onChange={(_, on) => void onSet(on)}
      />
    );
  if (info.type === 'choice')
    return (
      <Pick
        label={label}
        value={'Choice' in held ? held.Choice : 0}
        options={(info.options ?? []).map((name, i) => [i, name] as const)}
        onPick={(next) => void onSet(Number(next))}
      />
    );
  if (info.type === 'color')
    return (
      <Colour
        label={label}
        value={hex('Color' in held ? held.Color : [0, 0, 0, 1])}
        live={live}
        onSet={onSet}
      />
    );
  if (info.type === 'text')
    return (
      <TextBox
        label={label}
        value={'Text' in held ? held.Text : ''}
        onCommit={(text) => void onSet(text)}
      />
    );
  if (info.type === 'curve')
    return (
      <CurveEditor
        label={label}
        points={'Curve' in held ? held.Curve : []}
        hue={info.id.includes('_vs_')}
        live={live}
        onSet={onSet}
      />
    );
  if (info.type === 'wheel') {
    const [x, y] = point(held);
    return <Wheel label={label} value={[x ?? 0, y ?? 0]} onSet={onSet} />;
  }
  if (info.type === 'point') {
    const [x, y] = point(held);
    return (
      <Stack direction="row" spacing={1}>
        {(['X', 'Y'] as const).map((axis, i) => (
          <Value
            key={axis}
            label={`${label} ${axis}`}
            value={(i ? y : x) ?? 0}
            min={-Infinity}
            unit={(i ? y : x) === null ? 'auto' : axis}
            onCommit={(next) => void onSet(i ? [x ?? 0, next] : [next, y ?? 0])}
          />
        ))}
      </Stack>
    );
  }
  const now = number(held);
  const angle = info.type === 'angle';
  return (
    <Range
      label={label}
      {...(angle
        ? { min: Math.min(-180, now), max: Math.max(180, now), step: 1 }
        : range(info, now))}
      value={now}
      unit={angle ? '°' : info.unit}
      hard={{ min: info.min, max: info.max }}
      live={live}
      onSet={onSet}
    />
  );
}
