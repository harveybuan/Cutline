// The Object Mask tool: click an object on the monitor or drag a box around it, correct it with
// more clicks, and pick what its mask is for.
import type { IconName } from 'src/ui/icon';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Point, Matrix } from './pro-geometry';
import type { Use, Found, Choice } from './pro-object-model';

import { useRef, useState, useEffect, useCallback, useSyncExternalStore } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import CircularProgress from '@mui/material/CircularProgress';

import { Icon } from 'src/ui/icon';

import { follow } from './pro-follow';
import { Subjects, useSubjects } from './pro-subjects';
import { setTool } from './pro-graphics-tool';
import { chosen } from './pro-values';
import { ticks } from './engine-types';
import { ask, plain, change, notify, useClip, useEngine, useEffects, usePlayhead } from './engine';
import { Tool } from '../editor/editor-controls';
import { errorText } from '../studio/studio-api';
import { apply, invert, pathData } from './pro-geometry';
import {
  fits,
  STILL,
  withBox,
  cornersOf,
  otherPart,
  withClick,
  withoutLast,
} from './pro-object-model';

type Held = {
  choice?: Choice;
  found?: Found;
  /** The last answer with the clicks it is for. What is shown is always what would be masked. */
  last?: { choice: Choice; found: Found };
  /** The mask is for everything but the object. */
  outside: boolean;
  busy: boolean;
};
const NONE: Held = { outside: false, busy: false };
/** Whether a new mask is followed at once. Stays as it was left until Cutline is closed. */
let following = false;
let held = NONE;
const listeners = new Set<() => void>();
const put = (next: Held) => {
  held = next;
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const read = () => held;
const useHeld = () => useSyncExternalStore(subscribe, read, read);

/** Only the newest question counts. An answer to an earlier one is dropped. */
let turn = 0;
export function leaveObject() {
  turn += 1;
  put(NONE);
}
const request = ({ clip, time, clicks, part }: Choice) => ({ clip, clicks, part, seconds: time });
async function look(choice: Choice) {
  turn += 1;
  const mine = turn;
  if (!choice.clicks.length) {
    put({ ...held, choice, found: undefined, last: undefined, busy: false });
    return;
  }
  put({ ...held, choice, busy: true });
  try {
    const found = await ask<Found>('object.find', request(choice));
    if (mine === turn) put({ ...held, found, last: { choice, found }, busy: false });
  } catch (e) {
    if (mine !== turn) return;
    notify(plain(errorText(e)), true);
    // Back to the last clicks that found something. Those in between were never answered.
    put({ ...held, choice: held.last?.choice, found: held.last?.found, busy: false });
  }
}
/** How close the picture is to an object it goes along with. Changed later in Masks. */
const CLOSE = 1.4;
async function use(what: Use, zoom?: number) {
  const { choice, outside, busy } = held;
  if (!choice?.clicks.length || busy) return;
  turn += 1;
  const mine = turn;
  put({ ...held, busy: true });
  const done = await change<{ effect: number; mask: number }>('object.mask', {
    ...request(choice),
    use: what,
    outside,
  });
  if (done && (following || what === 'track'))
    void follow({ clip: choice.clip, ...done }, choice.time, 'both', zoom);
  // Somebody went on to something else before it was done.
  if (mine !== turn) return;
  if (!done) put({ ...held, busy: false });
  else {
    leaveObject();
    setTool('select');
  }
}

/** Page pixels around the picture that still take a press. */
const EDGE = 16;
const USES: [Exclude<Use, number>, string, IconName][] = [
  ['cutout', 'Cut out', 'material-symbols:content-cut-rounded'],
  ['blur', 'Blur', 'material-symbols:blur-on-rounded'],
  ['pixelate', 'Pixelate', 'material-symbols:grid-on-outline-rounded'],
  ['colour', 'Colour', 'material-symbols:palette-outline'],
  ['track', 'Only track', 'material-symbols:center-focus-strong-outline-rounded'],
];

/** Takes the clicks and shows the object. Lies on the picture, in page pixels. */
export function ObjectArea({
  clip,
  time,
  width,
  height,
  matrix,
  local,
}: {
  clip: number;
  time: number;
  width: number;
  height: number;
  /** From the clip's own pixels to the page. */
  matrix: Matrix;
  local: (event: { clientX: number; clientY: number }) => Point;
}) {
  const { choice, found, outside } = useHeld();
  const [drag, setDrag] = useState<{ from: Point; to: Point }>();
  const surface = useRef<SVGRectElement | null>(null);
  const area = useCallback((el: SVGRectElement | null) => {
    surface.current = el;
    el?.focus({ preventScroll: true });
  }, []);
  const id = useRef('object-' + Math.random().toString(36).slice(2)).current;
  const here = fits(choice, clip, time);
  // The picture under the clicks is another one now.
  useEffect(() => {
    if (held.choice && !fits(held.choice, clip, time)) leaveObject();
  }, [clip, time]);
  useEffect(() => leaveObject, []);

  const now: Choice = here ? choice! : { clip, time, clicks: [] };
  const subjects = useSubjects(clip, time, !now.clicks.length);
  const back = invert(matrix);
  const file = (page: Point) => apply(back, page);
  const moved = drag && Math.hypot(drag.to[0] - drag.from[0], drag.to[1] - drag.from[1]) >= STILL;
  const keys = (e: KeyboardEvent) => {
    const does: Record<string, () => void> = {
      Escape: () => {
        leaveObject();
        setTool('select');
      },
      Backspace: () => now.clicks.length && void look(withoutLast(now)),
      Delete: () => now.clicks.length && void look(withoutLast(now)),
      // From the keyboard the first click goes to the middle, and then the mask cuts out.
      Enter: () =>
        now.clicks.length
          ? void use('cutout')
          : void look(withClick(now, file([width / 2, height / 2]), false)),
    };
    if (!does[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    does[e.key]();
  };
  const press = (e: PointerEvent<SVGRectElement>) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = local(e);
    setDrag({ from: at, to: at });
  };
  const release = (e: PointerEvent) => {
    if (!drag) return;
    setDrag(undefined);

    const [[x0, y0], [x1, y1]] = [drag.from, drag.to];
    const corners: Point[] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    if (moved) void look(withBox(now, corners.map(file)));
    else void look(withClick(now, file(drag.from), e.altKey));
  };
  const shape = here && found ? found.outlines.map((o) => pathData(o.path, matrix)).join('') : '';
  return (
    <g>
      {shape && (
        <g pointerEvents="none">
          <path
            d={outside ? `M0 0H${width}V${height}H0Z${shape}` : shape}
            fill="#4c9dff"
            fillOpacity={0.38}
            fillRule="evenodd"
          />
          <path d={shape} fill="none" stroke="#000" strokeOpacity={0.5} strokeWidth={3} />
          <path id={id} d={shape} fill="none" stroke="#fff" strokeWidth={1.5} />
        </g>
      )}
      <rect
        ref={area}
        // A box may begin a little outside the picture. It ends at the picture's edge.
        x={-EDGE}
        y={-EDGE}
        width={width + 2 * EDGE}
        height={height + 2 * EDGE}
        fill="transparent"
        role="button"
        tabIndex={0}
        data-object-area=""
        aria-label="Click an object, or drag a box around it. Option-click takes away, Backspace takes the last click back, Escape leaves."
        style={{ cursor: 'crosshair', outline: 'none' }}
        onKeyDown={keys}
        onPointerDown={press}
        onPointerMove={(e) => drag && setDrag({ ...drag, to: local(e) })}
        onPointerUp={release}
        onPointerCancel={() => setDrag(undefined)}
      />
      {!now.clicks.length && !drag && (
        <Subjects
          all={subjects}
          matrix={matrix}
          width={width}
          height={height}
          choose={(subject) => {
            // The name goes away. Without this Backspace would reach the timeline.
            surface.current?.focus({ preventScroll: true });
            void look(withBox(now, cornersOf(subject)));
          }}
        />
      )}
      <g pointerEvents="none">
        {here &&
          now.clicks.map((click, i) => {
            const [x, y] = apply(matrix, [click[0], click[1]]);
            if (click[2] > 1) return null;
            return (
              <g key={i} transform={`translate(${x} ${y})`}>
                <circle
                  r={6}
                  fill={click[2] ? '#2BC266' : '#FF5A3C'}
                  stroke="#fff"
                  strokeWidth={1.5}
                />
                <path d={click[2] ? 'M-3 0H3M0 -3V3' : 'M-3 0H3'} stroke="#fff" strokeWidth={1.5} />
              </g>
            );
          })}
        {moved && (
          <rect
            x={Math.min(drag.from[0], drag.to[0])}
            y={Math.min(drag.from[1], drag.to[1])}
            width={Math.abs(drag.to[0] - drag.from[0])}
            height={Math.abs(drag.to[1] - drag.from[1])}
            fill="none"
            stroke="#ffd54a"
            strokeDasharray="5 4"
            strokeWidth={1.5}
          />
        )}
      </g>
    </g>
  );
}

/** Every other effect of the clip that can have a mask. */
function OnEffect({ clip, disabled }: { clip: number; disabled: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  const detail = useClip(clip);
  const known = useEffects();
  const all = (detail?.clip.id === clip ? detail.clip.effects : []).flatMap((e, index) => {
    const info = known.find((k) => k.id === e.effect);
    const can = info?.kind === 'Video' && !['motion', 'opacity', 'time_remap'].includes(e.effect);
    return can ? [{ index, name: info.name }] : [];
  });
  if (!all.length) return null;
  return (
    <>
      <Button
        size="small"
        color="inherit"
        disabled={disabled}
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ px: 1, minWidth: 0, fontSize: 12 }}
      >
        On an effect…
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(undefined)}>
        {all.map(({ index, name }) => (
          <MenuItem
            dense
            key={index}
            onClick={() => {
              setAnchor(undefined);
              void use(index);
            }}
          >
            {name}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
/** What can be done with the object, in a row above the picture, which must stay free. */
export function ObjectBar() {
  const { choice, found, outside, busy } = useHeld();
  const [along, setAlong] = useState(following);
  const { sequence } = useEngine();
  const time = usePlayhead();
  const now = ticks(time);
  const shown = chosen(sequence).find((c) => c.video && c.start <= now && now < c.end);
  const clip = shown?.clip;
  const here = fits(choice, clip, time);
  const ready = here && !!found && !!choice?.clicks.length;
  const smaller = otherPart(ready ? found : undefined, -1);
  const larger = otherPart(ready ? found : undefined, 1);
  const size = (part?: number) => part !== undefined && void look({ ...choice!, part });
  return (
    <Stack
      direction="row"
      role="toolbar"
      flexWrap="wrap"
      alignItems="center"
      aria-label="Object mask"
      aria-busy={busy}
      // The picture keeps the keyboard, so Backspace and Escape go on working.
      onMouseDown={(e) => e.preventDefault()}
      sx={{
        px: 1.25,
        pb: 0.5,
        gap: 0.5,
        minHeight: 36,
        // One row also in a small monitor, or the picture would jump.
        '@container (max-width: 660px)': { '& .MuiButton-startIcon': { display: 'none' } },
      }}
    >
      {busy && <CircularProgress size={16} sx={{ mx: 0.5 }} aria-label="Looking" />}
      {!ready ? (
        <Typography variant="caption" sx={{ px: 1, py: 0.5 }}>
          {busy
            ? 'Looking for the object…'
            : clip === undefined
              ? 'Select a video clip first.'
              : 'Click a name or an object, or drag a box around it.'}
        </Typography>
      ) : (
        <>
          {found.part !== null && (
            <>
              <Tool
                label="Smaller: a part of it"
                disabled={busy || smaller === undefined}
                icon="material-symbols:zoom-in-map-rounded"
                onClick={() => size(smaller)}
              />
              <Tool
                label="Larger: what it belongs to"
                disabled={busy || larger === undefined}
                icon="material-symbols:zoom-out-map-rounded"
                onClick={() => size(larger)}
              />
            </>
          )}
          <ToggleButton
            size="small"
            value="outside"
            selected={outside}
            onChange={() => put({ ...held, outside: !outside })}
            sx={{ py: 0.25, px: 1, fontSize: 11.5 }}
          >
            Everything else
          </ToggleButton>
          <ToggleButton
            size="small"
            value="follow"
            selected={along}
            onChange={() => {
              following = !along;
              setAlong(following);
            }}
            sx={{ py: 0.25, px: 1, fontSize: 11.5 }}
          >
            Follow it
          </ToggleButton>
          {USES.map(([id, label, icon]) => (
            <Button
              key={id}
              size="small"
              color="inherit"
              disabled={busy}
              data-object-use={id}
              startIcon={<Icon icon={icon} width={16} />}
              onClick={() => void use(id)}
              sx={{ px: 1, minWidth: 0, fontSize: 12 }}
            >
              {label}
            </Button>
          ))}
          <Button
            size="small"
            color="inherit"
            disabled={busy}
            title="The picture moves along and keeps the object in the middle"
            startIcon={<Icon icon="material-symbols:zoom-in-map-rounded" width={16} />}
            onClick={() => void use('track', CLOSE)}
            sx={{ px: 1, minWidth: 0, fontSize: 12 }}
          >
            Crop zoom
          </Button>
          {clip !== undefined && <OnEffect clip={clip} disabled={busy} />}
        </>
      )}
    </Stack>
  );
}
