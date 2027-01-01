// What can be grabbed on the picture: the selected clip's box, a title's layers and the mask
// paths. Every change is a command; the picture and the boxes follow the engine.
import type { Editing } from './pro-overlay-draw';
import type { Press } from './pro-mask-panel';
import type { ClipDetail, Value as Held } from './engine-types';
import type { Point, Matrix, Transform } from './pro-geometry';
import type { PointerEvent } from 'react';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { ticks } from './engine-types';
import { useQuery } from './pro-fields';
import { chosen, latest } from './pro-values';
import { useViewer } from './pro-viewer';
import { MotionPath } from './pro-viewer-motion';
import { waiting, useVideos } from './pro-youtube';

import { Grip, arrow, MaskPaths } from './pro-mask-panel';
import { run, useClip, useEngine, usePlayhead } from './engine';
import { useOverlay, takeTyping } from './pro-graphics-tool';
import { Draw, usePlace, TextEditor, transformOf } from './pro-overlay-draw';
import {
  add,
  axis,
  join,
  apply,
  minus,
  turned,
  scaled,
  snapMove,
  invert,
  scaling,
  matrixOf,
} from './pro-geometry';

export { OverlayTools } from './pro-overlay-draw';

/** Pointer drags on the picture, one request at a time and one undo step for each press. */
function useGesture() {
  const surface = useRef<SVGSVGElement>(null);
  const [send] = useState(latest);
  const held = useRef<{ from: Point; move: Parameters<Press>[1]; begun: boolean }>(undefined);
  const local = (e: { clientX: number; clientY: number }): Point => {
    const frame = surface.current!.getBoundingClientRect();
    return [e.clientX - frame.left, e.clientY - frame.top];
  };
  const press: Press = (event, move) => {
    if (event.button) return;
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as SVGElement).focus();
    held.current = { from: local(event), move, begun: false };
  };
  const drag = (e: PointerEvent) => {
    const now = held.current;
    if (!now) return;
    if (!e.buttons) {
      held.current = undefined;
      return;
    }
    const to = local(e);
    if (!now.begun && Math.hypot(...minus(to, now.from)) < 3) return;
    // Only once it moves, so that clicks and double-clicks still reach what was pressed.
    surface.current!.setPointerCapture(e.pointerId);
    void send(now.move(to, now.from, { shift: e.shiftKey, alt: e.altKey }), !now.begun);
    now.begun = true;
  };
  const release = () => {
    held.current = undefined;
  };
  return { surface, local, press, drag, release };
}

type Props = Partial<Pick<Transform, 'position' | 'anchor' | 'scale' | 'scaleWidth' | 'rotation'>>;
type Send = (props: Props, begin: boolean) => Promise<unknown>;

/** A box with grips around one thing that has a position, scale, rotation and anchor. */
function Handles({
  name,
  base,
  t,
  bounds: [x0, y0, x1, y1],
  locked,
  press,
  send,
  nudge,
  snap,
  onDoubleClick,
}: {
  name: string;
  /** From the space the position is in to the shown picture. */
  base: Matrix;
  t: Transform;
  /** The thing's own box, before it is placed. */
  bounds: number[];
  locked: boolean;
  press: Press;
  send: Send;
  /** A change from the keyboard, its own undo step. */
  nudge: (props: Props) => void;
  /** Catches a move on guides and frame lines. Option moves freely. */
  snap?: (delta: Point) => Point;
  onDoubleClick?: () => void;
}) {
  const m = join(base, matrixOf(t));
  const local: Point[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const corners = local.map((c) => apply(m, c));
  const parent = (page: Point) => apply(invert(base), page);
  const middle = apply(m, [(x0 + x1) / 2, (y0 + y1) / 2]);
  const top = apply(m, [(x0 + x1) / 2, y0]);
  const length = Math.hypot(...minus(top, middle)) || 1;
  const spin = add(top, [
    ((top[0] - middle[0]) / length) * 24,
    ((top[1] - middle[1]) / length) * 24,
  ]);
  const anchor = apply(m, t.anchor);
  const size = (corner: Point, to: Point, even: boolean) => {
    const next = scaled(t, corner, to, even);
    // A locked width follows the height by itself.
    return locked ? { scale: next.scale } : next;
  };
  const sized = (event: PointerEvent, corner: Point) =>
    press(event, (to, _, { shift }) => {
      const next = size(corner, parent(to), locked || shift);
      return (begin) => send(next, begin);
    });
  return (
    <g>
      <polygon
        points={corners.map((c) => c.join(',')).join(' ')}
        fill="transparent"
        stroke="#4c9dff"
        strokeWidth={1.5}
        role="button"
        tabIndex={0}
        aria-label={`Move ${name}. Arrow keys nudge it.`}
        style={{ cursor: 'move' }}
        onPointerDown={(event) =>
          press(event, (to, from, { shift, alt }) => {
            const moved = minus(parent(to), parent(from));
            const delta = axis(snap && !alt ? snap(moved) : moved, shift);
            return (begin) => send({ position: add(t.position, delta) }, begin);
          })
        }
        onKeyDown={(e) => {
          const by = arrow(e);
          if (by) nudge({ position: add(t.position, by) });
        }}
        onDoubleClick={onDoubleClick}
      />
      <line x1={top[0]} y1={top[1]} x2={spin[0]} y2={spin[1]} stroke="#4c9dff" />
      {corners.map((c, i) => (
        <Grip
          key={i}
          square
          at={c}
          cursor={i % 2 ? 'nesw-resize' : 'nwse-resize'}
          label={`Scale ${name}, corner ${i + 1}`}
          onPointerDown={(e) => sized(e, local[i])}
          onKeyDown={(e) => {
            const by = arrow(e);
            if (!by) return;
            const k = 1 + (by[0] - by[1]) / 100;
            nudge({
              scale: Math.max(0, t.scale * k),
              ...(!locked && { scaleWidth: Math.max(0, t.scaleWidth * k) }),
            });
          }}
        />
      ))}
      <Grip
        at={spin}
        cursor="grab"
        label={`Rotate ${name}`}
        onPointerDown={(event) =>
          press(event, (to, from, { shift }) => {
            const rotation = turned(t.rotation, t.position, parent(from), parent(to), shift);
            return (begin) => send({ rotation }, begin);
          })
        }
        onKeyDown={(e) => {
          const by = arrow(e);
          if (by) nudge({ rotation: t.rotation + by[0] - by[1] });
        }}
      />
      <g stroke="#4c9dff" strokeWidth={1.5} pointerEvents="none">
        <line x1={anchor[0] - 9} y1={anchor[1]} x2={anchor[0] + 9} y2={anchor[1]} />
        <line x1={anchor[0]} y1={anchor[1] - 9} x2={anchor[0]} y2={anchor[1] + 9} />
      </g>
      <Grip
        at={anchor}
        filled
        label={`Anchor point of ${name}`}
        cursor="crosshair"
        onPointerDown={(event) =>
          press(event, (to) => {
            // The position goes along, so the picture stays where it is.
            const position = parent(to);
            const next = apply(invert(matrixOf(t)), position);
            return (begin) => send({ anchor: next, position }, begin);
          })
        }
        onKeyDown={(e) => {
          const by = arrow(e);
          if (!by) return;
          const position = add(parent(anchor), by);
          nudge({ position, anchor: apply(invert(matrixOf(t)), position) });
        }}
      />
    </g>
  );
}

type Layer = {
  layer: number;
  effectIndex: number;
  name: string;
  text: string | null;
  quad: Point[];
  localBounds: number[];
};

function Layers({
  detail,
  base,
  time,
  press,
  edit,
}: {
  detail: ClipDetail;
  /** From the title's canvas to the shown picture. */
  base: Matrix;
  time: number;
  press: Press;
  edit: (editing: Editing) => void;
}) {
  const clip = detail.clip.id;
  const layers = useQuery<{ layers: Layer[] }>('graphics.list', { clip }, time)?.layers ?? [];
  const picked = useQuery<{ graphic_layers?: number[] }>('state.inspect');
  const open =
    layers.find((l) => l.layer === picked?.graphic_layers?.[0]) ?? layers[layers.length - 1];
  const change = (layer: number, props: Props, gesture: object) => {
    const { scaleWidth, ...rest } = props;
    const sent = { ...rest, ...(scaleWidth !== undefined && { scale_width: scaleWidth }) };
    return run('graphics.set', { clip, layer, props: sent, ...gesture });
  };
  const write = (l: Layer) =>
    l.text !== null &&
    edit({ clip, layer: l.layer, text: l.text, at: apply(base, l.quad[0] ?? [0, 0]) });
  const { asked } = useOverlay();
  useEffect(() => {
    // Asked for by the action "Type in the chosen text".
    if (asked && open && takeTyping()) write(open);
  });
  return (
    <g>
      {layers
        .filter((l) => l !== open)
        .map((l) => {
          const select = () => void run('graphics.selectLayer', { clip, layers: [l.layer] });
          return (
            <polygon
              key={l.layer}
              points={l.quad.map((p) => apply(base, p).join(',')).join(' ')}
              fill="transparent"
              stroke="#4c9dff"
              strokeDasharray="4 4"
              role="button"
              tabIndex={0}
              aria-label={`Select ${l.name}`}
              style={{ cursor: 'pointer' }}
              onPointerDown={(e) => {
                e.stopPropagation();
                select();
              }}
              onKeyDown={(e) => e.key === 'Enter' && select()}
            />
          );
        })}
      {open &&
        (() => {
          const { t, locked } = transformOf(
            detail.now[open.effectIndex] as Record<string, Held> | undefined,
            [0, 0],
            [0, 0]
          );
          return (
            <Handles
              key={open.layer}
              name={open.name}
              base={base}
              t={t}
              locked={locked}
              bounds={open.localBounds}
              press={press}
              send={(props, begin) => change(open.layer, props, { merge: true, begin })}
              nudge={(props) => void change(open.layer, props, {})}
              onDoubleClick={() => write(open)}
            />
          );
        })()}
    </g>
  );
}

/** The selected clip: its box, or its layers when it is a title, and its masks on top. */
function Selected({
  clip,
  zoom,
  time,
  press,
  edit,
}: {
  clip: number;
  /** Shown pixels for each pixel of the frame. */
  zoom: number;
  time: number;
  press: Press;
  edit: (editing: Editing) => void;
}) {
  const detail = useClip(clip);
  if (detail?.clip.id !== clip) return null;
  return <Placed detail={detail} zoom={zoom} time={time} press={press} edit={edit} />;
}

function Placed({
  detail,
  zoom,
  time,
  press,
  edit,
}: {
  detail: ClipDetail;
  zoom: number;
  time: number;
  press: Press;
  edit: (editing: Editing) => void;
}) {
  const place = usePlace(detail);
  const { guides: kept, hidden, snap: snapping } = useViewer();
  const guides = hidden ? [] : kept;
  const { sequence } = useEngine();
  if (!place || !sequence) return null;
  const { t, locked, size, index, graphic } = place;
  /** Puts the clip's edges and middle on the frame's lines and the guides when they are near. */
  const snap = (delta: Point) => {
    const m = matrixOf(t);
    const corners: Point[] = [
      [0, 0],
      [size.width, 0],
      [size.width, size.height],
      [0, size.height],
    ];
    const places = [0, 1].map((n) => {
      const all = corners.map((c) => apply(m, c)[n]);
      const [low, high] = [Math.min(...all), Math.max(...all)];
      return [low, (low + high) / 2, high];
    });
    const lines = (axis: 'x' | 'y', length: number) => [
      0,
      length / 2,
      length,
      ...guides.filter((g) => g.axis === axis).map((g) => g.at),
    ];
    const { width, height } = sequence.settings;
    const found = { x: lines('x', width), y: lines('y', height) };
    return snapMove(delta, places, found, 6 / zoom);
  };
  const page = scaling(zoom);
  const matrix = join(page, matrixOf(t));
  const clip = detail.clip.id;
  const set = async (props: Props, gesture: { merge?: string; begin?: boolean }) => {
    const steps = Object.entries(props);
    for (let i = 0; i < steps.length; i += 1) {
      const [param, value] = steps[i];
      await run('effects.setParam', {
        clip,
        effect: index,
        param: param === 'scaleWidth' ? 'scale_width' : param,
        value,
        ...gesture,
        // Only the first may start the undo step, or each would be its own.
        ...(i > 0 && { begin: false }),
      });
    }
  };
  return (
    <>
      {graphic ? (
        <Layers detail={detail} base={matrix} time={time} press={press} edit={edit} />
      ) : (
        index >= 0 && (
          <Handles
            name="the clip"
            base={page}
            t={t}
            locked={locked}
            bounds={[0, 0, size.width, size.height]}
            press={press}
            send={(props, begin) => set(props, { merge: 'overlay', begin })}
            // One key for this press only, so both halves of a move undo together.
            nudge={(props) => void set(props, { merge: 'nudge', begin: true })}
            snap={snapping ? snap : undefined}
          />
        )
      )}
      {!graphic && index >= 0 && (
        <MotionPath detail={detail} index={index} zoom={zoom} press={press} />
      )}
      <MaskPaths clip={clip} time={time} matrix={matrix} press={press} />
    </>
  );
}

function Stage({ width, height }: { width: number; height: number }) {
  const { sequence } = useEngine();
  const { tool } = useOverlay();
  const time = usePlayhead();
  const videos = useVideos();
  const gesture = useGesture();
  const [editing, edit] = useState<Editing>();
  const now = ticks(time);
  const picked = chosen(sequence).find((c) => c.video && c.start <= now && now < c.end);
  const detail = useClip(picked?.clip);
  if (!sequence || waiting(sequence, videos, time)) return null;
  const zoom = width / sequence.settings.width;
  const ready = detail && detail.clip.id === picked?.clip ? detail : undefined;
  return (
    <Box sx={{ position: 'absolute', inset: 0, userSelect: 'none' }}>
      <svg
        ref={gesture.surface}
        width={width}
        height={height}
        aria-label="Controls on the picture"
        style={{ display: 'block', overflow: 'visible', touchAction: 'none' }}
        onPointerMove={gesture.drag}
        onPointerUp={gesture.release}
        onPointerCancel={gesture.release}
      >
        {picked && (
          <Selected
            key={picked.clip}
            clip={picked.clip}
            zoom={zoom}
            time={time}
            press={gesture.press}
            edit={edit}
          />
        )}
        {tool !== 'select' && (
          <Draw
            key={tool}
            tool={tool}
            detail={ready}
            width={width}
            height={height}
            zoom={zoom}
            local={gesture.local}
            edit={edit}
          />
        )}
      </svg>

      {editing && (
        <TextEditor
          key={`${editing.clip}:${editing.layer}`}
          editing={editing}
          close={() => edit(undefined)}
        />
      )}
    </Box>
  );
}

/** Lies over the shown picture. `width` and `height` are its size in page pixels. */
export function Overlay({ width, height }: { width: number; height: number }) {
  const { playing } = useEngine();
  if (playing || !width || !height) return null;
  return <Stage width={width} height={height} />;
}
