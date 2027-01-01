// The drawing tools of the picture, and where the engine puts a clip on it.
import type { IconName } from 'src/ui/icon';
import type { ToolId } from './pro-graphics-tool';
import type { Layer } from './pro-graphics-model';
import type { ClipDetail, Value as Held } from './engine-types';
import type { Point, Matrix, Transform } from './pro-geometry';
import type { KeyboardEvent } from 'react';

import { useRef, useState, useCallback } from 'react';

import Stack from '@mui/material/Stack';
import InputBase from '@mui/material/InputBase';

import { useQuery } from './pro-fields';
import { ObjectBar, ObjectArea } from './pro-object';
import { run, useEngine, usePlayhead } from './engine';
import { useViewer, setViewer } from './pro-viewer';
import { Tool } from '../editor/editor-controls';
import { setTool, useOverlay } from './pro-graphics-tool';
import { chosen, point, number } from './pro-values';
import { box, join, apply, minus, sizeOf, invert, scaling, matrixOf } from './pro-geometry';

const TOOLS: [ToolId, string, IconName][] = [
  ['select', 'Select', 'material-symbols:arrow-selector-tool-rounded'],
  ['type', 'Type: click for one line, drag for a box', 'material-symbols:title-rounded'],
  ['type-vertical', 'Vertical type', 'material-symbols:text-rotate-vertical-rounded'],
  ['rectangle', 'Rectangle', 'material-symbols:rectangle-outline-rounded'],
  ['ellipse', 'Ellipse', 'material-symbols:circle-outline'],
  ['path', 'Pen', 'material-symbols:draw-outline-rounded'],
  ['mask-ellipse', 'Draw an ellipse mask', 'material-symbols:vignette-rounded'],
  ['mask-box', 'Draw a rectangle mask', 'material-symbols:select-rounded'],
  ['mask-pen', 'Draw a mask with the pen', 'material-symbols:polyline-outline-rounded'],
  [
    'mask-object',
    'Object mask: click an object, or drag a box around it',
    'material-symbols:ink-selection-rounded',
  ],
];

export function OverlayTools() {
  const { tool } = useOverlay();
  const { safe } = useViewer();
  const { sequence } = useEngine();
  const clip = chosen(sequence).some((c) => c.video);
  return (
    <>
      <Stack
        direction="row"
        role="toolbar"
        aria-label="Picture tools"
        flexWrap="wrap"
        sx={{ px: 1.25, py: 0.25 }}
      >
        {TOOLS.map(([id, label, icon]) => (
          <Tool
            key={id}
            label={label}
            icon={icon}
            active={tool === id}
            disabled={id.startsWith('mask') && !clip}
            onClick={() => setTool(id)}
          />
        ))}
        <Tool
          label={safe ? 'Hide safe margins' : 'Show safe margins'}
          icon="material-symbols:grid-guides-outline-rounded"
          active={safe}
          onClick={() => setViewer({ safe: !safe })}
        />
      </Stack>
      {tool === 'mask-object' && <ObjectBar />}
    </>
  );
}

export type Editing = {
  clip: number;
  layer: number;
  text: string;
  at: Point;
  /** How wide a text box is on the shown picture. */
  width?: number;
};
type Size = { width: number; height: number; par: number };
/** The pixels of a clip's own picture. Titles and anything unknown are as large as the frame. */
function useSize(detail: ClipDetail, graphic: boolean): Size | undefined {
  const { sequence } = useEngine();
  const { item } = detail.clip;
  const found = useQuery<{ fields: { id: string; value: string }[] }>(
    'metadata.get',
    graphic ? {} : { item }
  );
  const frame = sequence && { ...sequence.settings, par: 1 };
  if (graphic) return frame;
  if (!found) return undefined;
  return sizeOf(found.fields.find((f) => f.id === 'Video Info')?.value ?? '') ?? frame;
}

/** An effect's settings at the playhead as a transform. */
export function transformOf(now: Record<string, Held> | undefined, middle: Point, centre: Point) {
  const at = (value: Held | undefined, other: Point): Point => {
    const [x, y] = point(value);
    return [x ?? other[0], y ?? other[1]];
  };
  const locked = !(now?.uniform_scale && 'Bool' in now.uniform_scale && !now.uniform_scale.Bool);
  const scale = number(now?.scale, 100);
  const t: Transform = {
    position: at(now?.position, middle),
    anchor: at(now?.anchor, centre),
    scale,
    scaleWidth: locked ? scale : number(now?.scale_width, 100),
    rotation: number(now?.rotation),
    par: 1,
    fit: 1,
  };
  return { t, locked };
}

const isGraphic = (detail: ClipDetail) =>
  detail.clip.effects.some((e) => e.effect.startsWith('graphic_'));

/** Where the engine puts a clip: its Motion effect over the middle of the frame. */
export function usePlace(detail: ClipDetail) {
  const { sequence } = useEngine();
  const graphic = isGraphic(detail);
  const size = useSize(detail, graphic);
  if (!size || !sequence) return undefined;
  const { width, height } = sequence.settings;
  const index = detail.clip.effects.findIndex((e) => e.effect === 'motion');
  const on = detail.clip.effects[index]?.enabled;
  const found = transformOf(
    on ? (detail.now[index] as Record<string, Held>) : undefined,
    [width / 2, height / 2],
    [size.width / 2, size.height / 2]
  );
  const fills = (detail.clip as { scale_to_frame?: boolean }).scale_to_frame;
  const fit = fills ? Math.min(width / (size.width * size.par), height / size.height) : 1;
  return { ...found, t: { ...found.t, par: size.par, fit }, size, index: on ? index : -1, graphic };
}

/** Drawing a new shape, mask or text on the picture. */
export function Draw({
  tool,
  detail,
  width,
  height,
  zoom,
  local,
  edit,
}: {
  tool: ToolId;
  /** The selected clip, when it is under the playhead. */
  detail?: ClipDetail;
  width: number;
  height: number;
  zoom: number;
  local: (event: { clientX: number; clientY: number }) => Point;
  edit: (editing: Editing) => void;
}) {
  const [from, setFrom] = useState<Point>();
  const [to, setTo] = useState<Point>();
  const [points, setPoints] = useState<Point[]>([]);
  // Takes the keyboard when it appears, which can be a moment after the tool was chosen.
  const area = useCallback((el: SVGRectElement | null) => el?.focus(), []);
  const time = usePlayhead();
  const masking = tool.startsWith('mask');
  const pen = tool === 'path' || tool === 'mask-pen';
  const done = () => setTool('select');
  const typing = tool === 'type' || tool === 'type-vertical';
  // Clicking a text that is there already types in it instead of making another.
  const titles = useQuery<{ layers: (Layer & { quad: Point[] })[] }>(
    'graphics.list',
    detail && isGraphic(detail) ? { clip: detail.clip.id } : {}
  )?.layers;

  const finish = async (target: (p: Point) => Point, drawn: Point[]) => {
    if (drawn.length < 3) return;
    const path = drawn.map(target);
    done();
    if (masking) await run('masks.add', { clip: detail!.clip.id, shape: 'bezier', path });
    else
      await run('graphics.newShape', {
        shape: 'path',
        position: path[0],
        points: path.map((p) => minus(p, path[0])),
        ...(detail && isGraphic(detail) && { clip: detail.clip.id }),
      });
  };
  const place = async (target: (p: Point) => Point, start: Point, end: Point) => {
    const graphic = detail && isGraphic(detail) ? detail.clip.id : undefined;
    done();
    if (typing) {
      const vertical = tool === 'type-vertical';
      const dragged = Math.hypot(...minus(end, start)) >= 4;
      const hit =
        !dragged && graphic !== undefined
          ? [...(titles ?? [])]
              .reverse()
              .find((l) => l.text !== null && l.enabled && inside(target(start), l.quad))
          : undefined;
      if (hit) {
        await run('graphics.selectLayer', { clip: graphic, layers: [hit.layer] });
        edit({ clip: graphic!, layer: hit.layer, text: hit.text!, at: [start[0], start[1]] });
        return;
      }
      // Vertical text has no box.
      const area = dragged && !vertical ? box(target(start), target(end)) : undefined;
      const made = await run<{ clip: number; layer: number }>('graphics.newText', {
        text: 'Text',
        position: area ? minus(area.center, [area.size[0] / 2, area.size[1] / 2]) : target(start),
        ...(area && { box: area.size }),
        ...(vertical && { vertical }),
        ...(graphic === undefined ? { newClip: true } : { clip: graphic }),
      });
      if (made)
        edit({
          ...made,
          text: 'Text',
          at: area
            ? [Math.min(start[0], end[0]), Math.min(start[1], end[1])]
            : [start[0], start[1] - 100 * zoom],
          ...(area && { width: Math.abs(end[0] - start[0]) }),
        });
      return;
    }
    // A click without a drag draws the shape at its usual size.
    const dragged = Math.hypot(...minus(end, start)) >= 4;
    const drawn = box(target(start), target(dragged ? end : start));
    const size = dragged ? { size: drawn.size } : {};
    if (masking)
      await run('masks.add', {
        clip: detail!.clip.id,
        shape: tool === 'mask-box' ? 'rectangle' : 'ellipse',
        center: drawn.center,
        ...size,
      });
    else
      await run('graphics.newShape', {
        shape: tool,
        position: drawn.center,
        ...size,
        ...(graphic !== undefined && { clip: graphic }),
      });
  };

  const draw = (target: (p: Point) => Point, matrix?: Matrix) => {
    if (tool === 'mask-object')
      return matrix && detail ? (
        <ObjectArea
          clip={detail.clip.id}
          time={time}
          width={width}
          height={height}
          matrix={matrix}
          local={local}
        />
      ) : null;
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') done();
      else if (pen) void finish(target, points);
      // From the keyboard a shape or text goes to the middle.
      else void place(target, [width / 2, height / 2], [width / 2, height / 2]);
    };
    const shown = from && to ? box(from, to) : undefined;
    return (
      <g>
        <rect
          ref={area}
          width={width}
          height={height}
          fill="transparent"
          role="button"
          tabIndex={0}
          aria-label={
            pen
              ? 'Click to place points. Enter closes the shape, Escape cancels.'
              : 'Drag to draw. Enter places in the middle, Escape cancels.'
          }
          style={{
            cursor: tool === 'type-vertical' ? 'vertical-text' : typing ? 'text' : 'crosshair',
          }}
          onKeyDown={keys}
          onPointerDown={(e) => {
            if (e.button) return;
            e.preventDefault();
            e.currentTarget.focus();
            const at = local(e);
            if (!pen) {
              e.currentTarget.setPointerCapture(e.pointerId);
              setFrom(at);
              setTo(at);
              return;
            }
            const near = (p?: Point) => !!p && Math.hypot(...minus(p, at)) < 8;
            // A click on the first point closes; a double-click closes too.
            if (points.length > 2 && (near(points[0]) || near(points[points.length - 1])))
              void finish(target, points);
            else setPoints([...points, at]);
          }}
          onPointerMove={(e) => from && setTo(local(e))}
          onPointerUp={(e) => {
            if (!from) return;
            setFrom(undefined);
            void place(target, from, local(e));
          }}
        />
        <g fill="none" stroke="#ffd54a" strokeWidth={1.5} pointerEvents="none">
          {shown && (tool === 'rectangle' || tool === 'mask-box' || tool === 'type') && (
            <rect
              x={shown.center[0] - shown.size[0] / 2}
              y={shown.center[1] - shown.size[1] / 2}
              width={shown.size[0]}
              height={shown.size[1]}
            />
          )}
          {shown && (tool === 'ellipse' || tool === 'mask-ellipse') && (
            <ellipse
              cx={shown.center[0]}
              cy={shown.center[1]}
              rx={shown.size[0] / 2}
              ry={shown.size[1] / 2}
            />
          )}
          <polyline points={points.map((p) => p.join(',')).join(' ')} />
          {points.map((p, i) => (
            <circle key={i} cx={p[0]} cy={p[1]} r={3} />
          ))}
        </g>
      </g>
    );
  };

  // Titles and masks are placed in their clip's own pixels, so the clip's placing is undone.
  const frame = (page: Point) => apply(scaling(1 / zoom), page);
  if (detail && (masking || isGraphic(detail)))
    return <Inside detail={detail} zoom={zoom} draw={draw} />;
  return masking ? null : draw(frame);
}

function Inside({
  detail,
  zoom,
  draw,
}: {
  detail: ClipDetail;
  zoom: number;
  draw: (target: (p: Point) => Point, matrix: Matrix) => React.ReactNode;
}) {
  const place = usePlace(detail);
  if (!place) return null;
  const matrix = join(scaling(zoom), matrixOf(place.t));
  const back = invert(matrix);
  return draw((page) => apply(back, page), matrix);
}

/** Whether a point lies in a layer's box, which can be turned. */
function inside([x, y]: Point, quad: Point[]) {
  let odd = false;
  quad.forEach(([ax, ay], i) => {
    const [bx, by] = quad[(i + 1) % quad.length];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) odd = !odd;
  });
  return odd;
}

/** Text typed where it shows. Sent once, when the typing is done. */
export function TextEditor({ editing, close }: { editing: Editing; close: () => void }) {
  const [draft, setDraft] = useState(editing.text);
  const sent = useRef(false);
  const end = (keep: boolean) => {
    if (sent.current) return;
    sent.current = true;
    close();
    const { clip, layer, text } = editing;
    if (keep && draft && draft !== text) void run('graphics.setText', { clip, layer, text: draft });
  };
  return (
    <InputBase
      multiline
      autoFocus
      value={draft}
      inputProps={{ 'aria-label': 'Text on the picture' }}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => end(true)}
      onKeyDown={(e) => {
        // Typing must not start the editor's shortcuts.
        e.stopPropagation();
        if (e.key === 'Escape') end(false);
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          end(true);
        }
      }}
      sx={{
        position: 'absolute',
        left: Math.max(0, editing.at[0]),
        top: Math.max(0, editing.at[1]),
        minWidth: Math.max(180, editing.width ?? 0),
        px: 1,
        fontSize: 14,
        borderRadius: 1,
        border: '1px solid',
        borderColor: 'primary.main',
        bgcolor: 'background.paper',
      }}
    />
  );
}
