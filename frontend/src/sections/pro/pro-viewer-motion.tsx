// The way a clip moves: its position keyframes joined over the picture, each one to drag.
import type { Point } from './pro-geometry';
import type { Press } from './pro-mask-panel';
import type { ClipDetail } from './engine-types';

import { run } from './engine';
import { point } from './pro-values';
import { add, minus } from './pro-geometry';
import { Grip, arrow } from './pro-mask-panel';

export function MotionPath({
  detail,
  index,
  zoom,
  press,
}: {
  detail: ClipDetail;
  /** The Motion effect among the clip's effects. */
  index: number;
  /** Shown pixels for each pixel of the frame. */
  zoom: number;
  press: Press;
}) {
  const held = detail.clip.effects[index]?.params.position?.keyframes ?? [];
  const places = held.flatMap(({ time, value }) => {
    const [x, y] = point(value);
    return x === null || y === null ? [] : [{ time, at: [x, y] as Point }];
  });
  if (!places.length) return null;
  const shown = ([x, y]: Point): Point => [x * zoom, y * zoom];
  const set = (time: number, value: Point, gesture: { merge?: true; begin?: boolean }) =>
    run('effects.setKeyframe', {
      clip: detail.clip.id,
      effect: index,
      param: 'position',
      mediaTime: time,
      value,
      ...gesture,
    });
  return (
    <g>
      <polyline
        points={places.map((p) => shown(p.at).join(',')).join(' ')}
        fill="none"
        stroke="#ffd54a"
        strokeDasharray="5 3"
        pointerEvents="none"
      />
      {places.map((p, i) => (
        <Grip
          key={p.time}
          at={shown(p.at)}
          cursor="move"
          label={`Position keyframe ${i + 1}. Arrow keys nudge it.`}
          onPointerDown={(event) =>
            press(event, (to, from) => {
              const [x, y] = minus(to, from);
              const next = add(p.at, [x / zoom, y / zoom]);
              return (begin) => set(p.time, next, { merge: true, begin });
            })
          }
          onKeyDown={(e) => {
            const by = arrow(e);
            if (by) void set(p.time, add(p.at, by), {});
          }}
        />
      ))}
    </g>
  );
}
