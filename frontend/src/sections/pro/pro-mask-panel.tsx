// Masks of the selected clip: their settings in a panel, and their paths on the picture.
import type { Point, Matrix, Path } from './pro-geometry';
import type { PointerEvent, KeyboardEvent, MouseEvent } from 'react';

import { Fragment } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { chosen } from './pro-values';
import { objects } from './pro-follow-model';
import { JobRow, FollowCard } from './pro-follow';
import { Tool } from '../editor/editor-controls';
import { useQuery, useJobs } from './pro-fields';
import { run, useEngine, useEffects } from './engine';
import { Pick, Hint, panel, Range } from './pro-params';
import { add, axis, apply, minus, invert, nearest, pathData } from './pro-geometry';

export type Mask = {
  effect: number;
  effectId: string;
  mask: number;
  name: string;
  mode: string;
  inverted: boolean;
  selected: boolean;
  feather: number;
  opacity: number;
  expansion: number;
  /** How far from the line the edge is looked for in the picture. 0 is the line itself. */
  fine: number;
  path: Path;
  pathKeyframes?: number[];
};
/** What a drag does with each new place of the pointer, in pixels of the shown picture. */
export type Move = (to: Point, from: Point, keys: { shift: boolean; alt: boolean }) => Job;
type Job = (begin: boolean) => Promise<unknown>;
export type Press = (event: PointerEvent, move: Move) => void;

const MODES = ['none', 'add', 'subtract', 'intersect', 'lighten', 'darken', 'difference'];
const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** An arrow key as a step in pixels, ten times as far with Shift. */
export function arrow(event: KeyboardEvent): Point | undefined {
  const step = ARROWS[event.key];
  if (!step) return undefined;
  // The timeline moves the playhead with the same keys.
  event.preventDefault();
  event.stopPropagation();
  const far = event.shiftKey ? 10 : 1;
  return [step[0] * far, step[1] * far];
}

export function useMasks(clip: number, time: number) {
  return useQuery<{ masks: Mask[] }>('masks.list', { clip }, time)?.masks ?? [];
}

/** A round or square grip that can be dragged, and focused for the arrow keys. */
export function Grip({
  at,
  label,
  square,
  filled,
  cursor = 'pointer',
  onPointerDown,
  onKeyDown,
  onDoubleClick,
}: {
  at: Point;
  label: string;
  square?: boolean;
  filled?: boolean;
  cursor?: string;
  onPointerDown: (event: PointerEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onDoubleClick?: (event: MouseEvent) => void;
}) {
  const look = {
    fill: filled ? '#4c9dff' : '#fff',
    stroke: filled ? '#fff' : '#4c9dff',
    strokeWidth: 1.5,
  };
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onDoubleClick}
    >
      <title>{label}</title>
      {/* A wider place to catch than what is drawn. */}
      <circle cx={at[0]} cy={at[1]} r={9} fill="transparent" />
      {square ? (
        <rect x={at[0] - 4} y={at[1] - 4} width={8} height={8} {...look} />
      ) : (
        <circle cx={at[0]} cy={at[1]} r={4} {...look} />
      )}
    </g>
  );
}

/** The outlines of a clip's masks. `matrix` takes the file's pixels to the page. */
export function MaskPaths({
  clip,
  time,
  matrix,
  press,
}: {
  clip: number;
  time: number;
  matrix: Matrix;
  press: Press;
}) {
  const masks = useMasks(clip, time);
  const open = masks.find((m) => m.selected) ?? masks[0];
  if (!open) return null;
  const back = invert(matrix);
  const file = (page: Point) => apply(back, page);
  return (
    <g>
      {masks.map((mask) => {
        const at = { clip, effect: mask.effect, mask: mask.mask };
        const key = `${mask.effect}:${mask.mask}`;
        const d = pathData(mask.path, matrix);
        const picked = mask.effect === open.effect && mask.mask === open.mask;
        const select = () => void run('masks.select', at);
        const stroke = (
          <path
            d={d}
            fill="none"
            stroke="#ffd54a"
            strokeWidth={1.5}
            strokeDasharray={picked ? undefined : '5 4'}
            pointerEvents="none"
          />
        );
        // Masks of other effects can be chosen, not changed.
        if (mask.effect !== open.effect || !picked)
          return (
            <g key={key}>
              {stroke}
              <path
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth={10}
                role="button"
                tabIndex={0}
                aria-label={`Select ${mask.name}`}
                style={{ cursor: 'pointer' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  select();
                }}
                onKeyDown={(e) => e.key === 'Enter' && select()}
              />
            </g>
          );
        const drag = (event: PointerEvent) => {
          let sent: Point = [0, 0];
          press(event, (to, from, { shift }) => {
            const whole = axis(minus(file(to), file(from)), shift);
            return async (begin) => {
              const delta = minus(whole, sent);
              sent = whole;
              await run('masks.translate', { ...at, delta, merge: 'overlay', begin });
            };
          });
        };
        const move = (vertex: number, handle: string, to: Point, more = {}) =>
          run('masks.moveVertex', { ...at, vertex, handle, to, ...more });
        const grab = (event: PointerEvent, vertex: number, handle: string) =>
          press(event, (to, _, { alt }) => (begin) => {
            const extra = { merge: 'overlay', begin, ...(alt && { breakHandles: true }) };
            return move(vertex, handle, file(to), extra);
          });
        return (
          <g key={key}>
            <path
              d={d}
              fill="transparent"
              stroke="transparent"
              strokeWidth={10}
              role="button"
              tabIndex={0}
              aria-label={`Move ${mask.name}. Double-click the line to add a point.`}
              style={{ cursor: 'move' }}
              onPointerDown={drag}
              onKeyDown={(e) => {
                const delta = arrow(e);
                if (delta) void run('masks.translate', { ...at, delta });
              }}
              onDoubleClick={(e) => {
                const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
                const hit = nearest(mask.path, file([e.clientX - box.left, e.clientY - box.top]));
                void run('masks.addVertex', { ...at, after: hit.after, split: hit.split });
              }}
            />
            {stroke}
            {mask.path.vertices.map((v, i) => {
              const point = apply(matrix, v.p);
              const vertex = { ...at, vertex: i };
              return (
                <g key={i}>
                  {(['in', 'out'] as const).map((side) => {
                    const offset = v[side];
                    if (!offset[0] && !offset[1]) return null;
                    const end = apply(matrix, add(v.p, offset));
                    return (
                      <g key={side}>
                        <line
                          x1={point[0]}
                          y1={point[1]}
                          x2={end[0]}
                          y2={end[1]}
                          stroke="#ffd54a"
                        />
                        <Grip
                          at={end}
                          label={`Curve handle ${side} of point ${i + 1}`}
                          onPointerDown={(e) => grab(e, i, side)}
                          onKeyDown={(e) => {
                            const by = arrow(e);
                            if (by) void move(i, side, add(add(v.p, offset), by));
                          }}
                        />
                      </g>
                    );
                  })}
                  <Grip
                    square
                    at={point}
                    label={`Mask point ${i + 1}. Double-click to curve it, Delete to remove it.`}
                    onPointerDown={(e) => grab(e, i, 'point')}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      void run('masks.toggleVertexSmooth', vertex);
                    }}
                    onKeyDown={(e) => {
                      const by = arrow(e);
                      if (by) void move(i, 'point', add(v.p, by));
                      if (e.key === 'Enter') void run('masks.toggleVertexSmooth', vertex);
                      if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault();
                        e.stopPropagation();
                        void run('masks.removeVertex', vertex);
                      }
                    }}
                  />
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

function Settings({
  clip,
  mask,
  owner,
  watch,
}: {
  clip: number;
  mask: Mask;
  owner: string;
  /** For a mask that was drawn: its shape can also be moved along as it is. */
  watch?: () => void;
}) {
  const at = { clip, effect: mask.effect, mask: mask.mask };
  const track = async (direction: 'forward' | 'backward') => {
    if (await run('masks.track', { ...at, direction })) watch?.();
  };
  return (
    <Stack spacing={0.75} sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" alignItems="center">
        <Typography variant="subtitle2" noWrap sx={{ flex: 1, fontSize: 12.5 }}>
          {mask.name} on {owner}
        </Typography>
        <Tool
          label={`Edit ${mask.name} on the picture`}
          icon="material-symbols:edit-outline-rounded"
          active={mask.selected}
          onClick={() => void run('masks.select', at)}
        />
        {watch && (
          <>
            <Tool
              label={`Track ${mask.name} backward`}
              icon="material-symbols:skip-previous-rounded"
              onClick={() => void track('backward')}
            />
            <Tool
              label={`Track ${mask.name} forward`}
              icon="material-symbols:skip-next-rounded"
              onClick={() => void track('forward')}
            />
          </>
        )}
        <Tool
          label={`Invert ${mask.name}`}
          icon="material-symbols:invert-colors-rounded"
          active={mask.inverted}
          onClick={() => void run('masks.set', { ...at, inverted: !mask.inverted })}
        />
        <Tool
          label={`Delete ${mask.name}`}
          icon="material-symbols:delete-outline-rounded"
          onClick={() => void run('masks.remove', at)}
        />
      </Stack>
      <Pick
        label={`${mask.name} mode`}
        value={mask.mode.toLowerCase()}
        options={MODES.map((m) => [m, m.charAt(0).toUpperCase() + m.slice(1)] as const)}
        onPick={(mode) => void run('masks.set', { ...at, mode })}
      />
      {(
        [
          ['feather', 'Feather', 0, 200, 'px'],
          ['opacity', 'Opacity', 0, 100, '%'],
          ['expansion', 'Expansion', -200, 200, 'px'],
        ] as const
      ).map(([key, name, min, max, unit]) => (
        <Box key={key}>
          <Typography variant="caption" color="text.secondary">
            {name}
          </Typography>
          <Range
            label={`${mask.name} ${name}`}
            value={mask[key]}
            min={min}
            max={max}
            step={1}
            unit={unit}
            onSet={(value, gesture) =>
              run('masks.set', {
                ...at,
                [key]: value,
                ...(gesture && { merge: `panel:${key}`, begin: gesture.begin }),
              })
            }
          />
        </Box>
      ))}
    </Stack>
  );
}

/** One for all pieces and holes of an object, because the edge is that of their joined shape. */
function FineEdges({ clip, masks, name }: { clip: number; masks: Mask[]; name: string }) {
  return (
    <Box sx={{ px: 2, pb: 1.5 }}>
      <Typography variant="caption" color="text.secondary">
        Fine edges
      </Typography>
      <Range
        label={`${name} Fine edges`}
        value={Math.max(...masks.map((m) => m.fine))}
        min={0}
        max={100}
        step={1}
        unit="px"
        hard={{ min: 0, max: 200 }}
        onSet={async (value, gesture) => {
          const steps = masks.map(({ effect, mask }) => ({ clip, effect, mask, fine: value }));
          const merge = { merge: 'panel:fine', ...gesture };
          let done: unknown;
          for (const [i, step] of steps.entries())
            done = await run('masks.set', {
              ...step,
              ...merge,
              begin: !i && (gesture?.begin ?? true),
            });
          return done;
        }}
      />
      <Typography variant="caption" color="text.secondary">
        Finds hair and gaps near the line by their colour. Works best when the object and what is
        behind it have different colours.
      </Typography>
    </Box>
  );
}

function ClipMasks({ clip }: { clip: number }) {
  const masks = useMasks(clip, 0);
  const effects = useEffects();
  const owner = ({ effectId }: Mask) => effects.find((e) => e.id === effectId)?.name ?? effectId;
  const { jobs, watch } = useJobs();
  const tracking = jobs.filter((job) => !job.finished && job.label.startsWith('Track'));
  return (
    <Box sx={panel}>
      {tracking.map((job) => (
        <JobRow key={job.id} job={job} />
      ))}
      {!masks.length && (
        <Hint>This clip has no masks. Draw one, or click an object with the object mask tool.</Hint>
      )}
      {objects(masks).map((object) => (
        <Fragment key={`${object.effect}:${object.masks[0].mask}`}>
          <FollowCard
            clip={clip}
            object={object}
            busy={tracking.length > 0}
            owner={owner(object.masks[0])}
          />
          <FineEdges clip={clip} masks={object.masks} name={object.name} />
          {object.masks.map((mask) => (
            <Settings
              key={mask.mask}
              clip={clip}
              mask={mask}
              owner={owner(mask)}
              watch={object.object ? undefined : watch}
            />
          ))}
        </Fragment>
      ))}
    </Box>
  );
}

export function MaskPanel() {
  const { sequence } = useEngine();
  const clip = chosen(sequence).find((c) => c.video);
  if (!clip) return <Hint>Select a video clip to see its masks.</Hint>;
  return <ClipMasks key={clip.clip} clip={clip.clip} />;
}
