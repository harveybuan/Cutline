// A tone or hue curve. Click to add a point, drag it, double-click or press Delete to remove it.
import type { SetValue } from './pro-params';
import type { MouseEvent, PointerEvent, KeyboardEvent } from 'react';

import { useRef, useState } from 'react';

import Box from '@mui/material/Box';

import { useDrag } from './pro-params';

type Points = [number, number][];
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const rainbow = 'linear-gradient(90deg, #f443, #ff43, #4f43, #4ff3, #44f3, #f4f3, #f443)';

export function CurveEditor({
  label,
  points,
  hue,
  live,
  color = '#5BE5B4',
  onSet,
}: {
  label: string;
  points: Points;
  /** Hue curves are flat at the middle when they change nothing, and start empty. */
  hue?: boolean;
  live?: boolean;
  color?: string;
  onSet: SetValue;
}) {
  const drag = useDrag<Points>(onSet, live);
  const shown = drag.held ?? points;
  const grabbed = useRef<number>(undefined);
  const [focus, setFocus] = useState<number>();
  const at = (e: MouseEvent<SVGSVGElement>): [number, number] => {
    const box = e.currentTarget.getBoundingClientRect();
    return [
      clamp((e.clientX - box.left) / box.width),
      clamp(1 - (e.clientY - box.top) / box.height),
    ];
  };
  const moved = (i: number, [x, y]: [number, number]) => {
    // A point stays between its neighbours so the order never changes under the pointer.
    const low = i > 0 ? shown[i - 1][0] + 0.005 : 0;
    const high = i < shown.length - 1 ? shown[i + 1][0] - 0.005 : 1;
    return shown.map((p, k): [number, number] =>
      k === i ? [Math.min(high, Math.max(low, x)), clamp(y)] : p
    );
  };
  const remove = (i: number) => {
    if (!hue && shown.length <= 2) return;
    setFocus(undefined);
    void onSet(shown.filter((_, k) => k !== i));
  };
  const near = ([x, y]: [number, number]) =>
    shown.findIndex((p) => Math.abs(p[0] - x) < 0.04 && Math.abs(p[1] - y) < 0.08);
  const down = (e: PointerEvent<SVGSVGElement>) => {
    const [x, y] = at(e);
    let i = near([x, y]);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (i < 0) {
      const next: Points = [...shown, [x, y] as [number, number]].sort((a, b) => a[0] - b[0]);
      i = next.findIndex((p) => p[0] === x && p[1] === y);
      drag.change(next);
    }
    grabbed.current = i;
    setFocus(i);
  };
  const up = () => {
    grabbed.current = undefined;
    drag.release();
  };
  const keys = (e: KeyboardEvent, i: number) => {
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-0.01, 0],
      ArrowRight: [0.01, 0],
      ArrowUp: [0, 0.01],
      ArrowDown: [0, -0.01],
    };
    if (e.key === 'Delete' || e.key === 'Backspace') remove(i);
    else if (by[e.key])
      void onSet(moved(i, [shown[i][0] + by[e.key][0], shown[i][1] + by[e.key][1]]));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const ends: Points = shown.length
    ? [[0, shown[0][1]], ...shown, [1, shown[shown.length - 1][1]]]
    : [
        [0, 0.5],
        [1, 0.5],
      ];
  return (
    <Box
      component="svg"
      role="group"
      aria-label={label}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      onPointerDown={down}
      onPointerMove={(e: PointerEvent<SVGSVGElement>) => {
        if (grabbed.current !== undefined) drag.change(moved(grabbed.current, at(e)));
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={(e) => {
        const i = near(at(e));
        if (i >= 0) remove(i);
      }}
      sx={{
        width: 1,
        height: hue ? 90 : 170,
        display: 'block',
        overflow: 'visible',
        touchAction: 'none',
        cursor: 'crosshair',
        bgcolor: 'background.default',
        backgroundImage:
          hue && !label.startsWith('Luma') && !label.startsWith('Sat') ? rainbow : 'none',
        borderRadius: 1,
      }}
    >
      {[25, 50, 75].map((n) => (
        <path
          key={n}
          d={`M${n} 0V100M0 ${n}H100`}
          stroke="#94a0ad33"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <path
        d={hue ? 'M0 50H100' : 'M0 100L100 0'}
        stroke="#94a0ad66"
        strokeDasharray="3 3"
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
      <polyline
        points={ends.map(([x, y]) => `${x * 100},${100 - y * 100}`).join(' ')}
        stroke={color}
        strokeWidth={1.6}
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
      {shown.map(([x, y], i) => (
        <path
          key={i}
          role="button"
          tabIndex={0}
          aria-label={`${label} point ${i + 1}: in ${x.toFixed(2)}, out ${y.toFixed(2)}`}
          // A zero-length line with round ends stays round when the graph is stretched.
          d={`M${x * 100} ${100 - y * 100}h0`}
          stroke={focus === i ? '#fff' : color}
          strokeWidth={9}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          onFocus={() => setFocus(i)}
          onKeyDown={(e) => keys(e, i)}
        />
      ))}
    </Box>
  );
}
