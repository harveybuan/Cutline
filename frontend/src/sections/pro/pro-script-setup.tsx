// A setup on the page: its shared picture, the take numbers under it, and a coverage line with
// marks for every take.
import type { PointerEvent, KeyboardEvent } from 'react';
import type { Take } from './pro-script-model';
import type { Logged } from './pro-script-hooks';
import type { Row, Sizes, Placed } from './pro-script-layout';

import { useRef, useState } from 'react';

import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';

import { seconds } from './engine-types';
import { useStill } from './pro-script-hooks';
import { formatTime } from '../editor/editor-timeline';
import { covers, shuttle, stepped, takeLabel, lineColour, pictureTime } from './pro-script-model';
import {
  share,
  pinned,
  zigzag,
  markSize,
  anchorAt,
  pictureHeight,
  NUMBER_HEIGHT,
} from './pro-script-layout';

export const MARK = 'application/x-cutline-script-mark';
const NUMBER = 'application/x-cutline-script-take';

export type SetupDoes = {
  pickSetup: (slate: number) => void;
  pickTake: (slate: number, take: number, line?: number, extend?: boolean) => void;
  cueLine: (take: number, line: number) => void;
  markLine: (take: number, line: number) => void;
  cueMark: (take: number, mark: number, focus: boolean) => void;
  moveMark: (take: number, mark: number, line: number) => void;
  deleteMark: (take: number, mark: number) => void;
  cuePicture: (source: number, time: number) => void;
  setPicture: (take: number, time: number) => void;
  moveSetup: (slate: number, anchor: number, x: number, together: boolean) => void;
  moveTake: (take: number, to: { direction: -1 | 1 } | { toTake: number }) => void;
  deleteTake: (take: number) => void;
  deleteSlate: (slate: number) => void;
};

const focusRing = { '&:focus-visible': { outline: '2px solid #4c9dff' } };
const erase = (key: string) => key === 'Delete' || key === 'Backspace';
/** Keys used here must not also act on the edit. */
const own = (e: KeyboardEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

export function Setup({
  placed,
  rows,
  sizes,
  scroll,
  shown,
  picked,
  recording,
  logged,
  colour,
  does,
}: {
  placed: Placed;
  rows: Row[];
  sizes: Sizes;
  /** Where the page is scrolled to, when pictures are kept in view. */
  scroll?: number;
  /** The take whose picture stands for the setup. */
  shown?: Take;
  picked: { take?: number; mark?: number; slate?: number; lines: number[] };
  /** The take whose lines are being timed. */
  recording?: number;
  logged: Map<number, Logged>;
  colour: (name: string) => string;
  does: SetupDoes;
}) {
  const { slate, left, width, top, bottom, anchor, takes } = placed;
  const [drag, setDrag] = useState<{ x: number; y: number }>();
  const from = useRef<{ x: number; y: number }>(undefined);
  /** The frame being chosen while an arrow key is held. */
  const [draft, setDraft] = useState<{ take: number; time: number }>();
  const repeats = useRef(0);

  const high = pictureHeight(sizes.pictureWidth);
  const block = high + NUMBER_HEIGHT;
  const y = scroll === undefined ? top : pinned(top, scroll, bottom, block);
  const lines = rows.map((r) => ({ id: r.id, text: '' }));
  const moment = (take: Take) => (draft?.take === take.id ? draft.time : pictureTime(lines, take));
  const still = useStill(shown?.source, shown ? moment(shown) : 0);
  const outline =
    slate.outline_color && slate.outline_color !== 'Default'
      ? colour(slate.outline_color)
      : undefined;
  const label = (take: Take) =>
    takeLabel(logged.get(take.source)?.take, slate.takes.indexOf(take) + 1);
  const move = (row: number, x: number, together: boolean) =>
    does.moveSetup(
      slate.id,
      Math.min(rows.length - 1, Math.max(0, row)),
      share(x, sizes.width),
      together
    );

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button) return;
    from.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moved = (e: PointerEvent) => {
    if (!from.current) return;
    const next = { x: e.clientX - from.current.x, y: e.clientY - from.current.y };
    if (drag || Math.hypot(next.x, next.y) > 4) setDrag(next);
  };
  const up = (e: PointerEvent) => {
    from.current = undefined;
    if (!drag) return;
    setDrag(undefined);
    const row = anchorAt(rows, top + block + drag.y);
    if (row !== undefined) move(row, left + width / 2 + drag.x, e.metaKey || e.ctrlKey);
  };
  const pictureKeys = (e: KeyboardEvent) => {
    const step: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (step[e.key]) {
      own(e);
      const [row, across] = step[e.key];
      move(anchor + row, left + width / 2 + across * 16, e.metaKey || e.ctrlKey);
    } else if (erase(e.key)) {
      own(e);
      does.deleteSlate(slate.id);
    } else if (e.key === 'Enter' && shown) {
      own(e);
      does.cuePicture(shown.source, moment(shown));
    }
  };
  const numberKeys = (e: KeyboardEvent, take: Take) => {
    if (erase(e.key)) {
      own(e);
      return does.deleteTake(take.id);
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return undefined;
    own(e);
    const direction = e.key === 'ArrowLeft' ? -1 : 1;
    if (e.metaKey || e.ctrlKey) return does.moveTake(take.id, { direction });
    repeats.current = e.repeat ? repeats.current + 1 : 0;
    const frame = 254_016_000_000 / (logged.get(take.source)?.rate ?? 30);
    const next = stepped(
      moment(take),
      direction * shuttle(repeats.current),
      Math.round(frame),
      logged.get(take.source)?.length || Number.MAX_SAFE_INTEGER
    );
    does.pickTake(slate.id, take.id);
    return setDraft({ take: take.id, time: next });
  };
  /** The chosen frame is one step to undo, however long the key was held. */
  const commit = () => {
    if (draft) does.setPicture(draft.take, draft.time);
    setDraft(undefined);
  };

  return (
    <Box data-setup={slate.id}>
      <Box
        sx={{
          position: 'absolute',
          left,
          top: y,
          width,
          zIndex: 3,
          transform: drag ? `translate(${drag.x}px, ${drag.y}px)` : 'none',
        }}
      >
        <ButtonBase
          data-picture=""
          aria-label={`Picture of setup ${slate.name}${shown ? `, showing take ${label(shown).full}` : ''}`}
          aria-pressed={picked.slate === slate.id}
          title={`${slate.name}. Drag to move; hold Command to move its takes too`}
          onPointerDown={down}
          onPointerMove={moved}
          onPointerUp={up}
          onPointerCancel={() => {
            from.current = undefined;
            setDrag(undefined);
          }}
          onClick={() => does.pickSetup(slate.id)}
          onDoubleClick={() => shown && does.cuePicture(shown.source, moment(shown))}
          onKeyDown={pictureKeys}
          sx={{
            display: 'flex',
            mx: 'auto',
            width: sizes.pictureWidth,
            height: high,
            overflow: 'hidden',
            cursor: 'move',
            touchAction: 'none',
            bgcolor: 'grey.900',
            color: 'grey.300',
            fontSize: 11,
            border: 2,
            borderColor: outline ?? (picked.slate === slate.id ? 'primary.main' : 'divider'),
            ...focusRing,
          }}
        >
          {still ? (
            <Box
              component="img"
              src={still}
              alt=""
              draggable={false}
              sx={{ width: 1, height: 1, objectFit: 'cover' }}
            />
          ) : (
            slate.name
          )}
        </ButtonBase>
        <Box sx={{ position: 'relative', height: NUMBER_HEIGHT }}>
          {takes.map((place) => {
            const take = slate.takes.find((t) => t.id === place.id)!;
            const text = label(take);
            const chosen = picked.take === take.id;
            return (
              <ButtonBase
                translate="no"
                key={take.id}
                draggable
                aria-label={`${slate.name} take ${text.full}`}
                aria-pressed={chosen}
                title={`${slate.name} take ${text.full}. Left and Right change its picture`}
                onClick={() => does.pickTake(slate.id, take.id)}
                onKeyDown={(e) => numberKeys(e, take)}
                onKeyUp={(e) => e.key.startsWith('Arrow') && commit()}
                onBlur={commit}
                onDragStart={(e) => e.dataTransfer.setData(NUMBER, `${take.id}`)}
                onDragOver={(e) => e.dataTransfer.types.includes(NUMBER) && e.preventDefault()}
                onDrop={(e) => {
                  const other = Number(e.dataTransfer.getData(NUMBER));
                  if (!other) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (slate.takes.some((t) => t.id === other))
                    does.moveTake(other, { toTake: take.id });
                }}
                sx={{
                  position: 'absolute',
                  left: place.x - left - 8,
                  width: 16,
                  height: 16,
                  fontSize: 10,
                  border: 1,
                  borderColor: outline ?? 'divider',
                  bgcolor: chosen ? 'primary.main' : 'background.paper',
                  color: chosen ? 'primary.contrastText' : 'text.primary',
                  ...focusRing,
                }}
              >
                {text.short}
              </ButtonBase>
            );
          })}
        </Box>
      </Box>
      {takes.map((place) => {
        const take = slate.takes.find((t) => t.id === place.id)!;
        const name = `${slate.name} take ${label(take).full}`;
        const covered = covers(lines, take);
        const stop =
          picked.take === take.id ? covered.find((id) => picked.lines.includes(id)) : undefined;
        const start = y + block;
        const first = rows[place.first].top;
        const size = markSize(sizes.lineWidth);
        const thick = sizes.lineWidth * (picked.take === take.id ? 1.5 : 1);
        return (
          <Box key={take.id} role="group" aria-label={`Coverage of ${name}`}>
            {first > start && (
              <Box
                sx={{
                  position: 'absolute',
                  left: place.x,
                  top: start,
                  height: first - start,
                  borderLeft: 1,
                  borderColor: outline ?? 'divider',
                }}
              />
            )}
            {rows.slice(place.first, place.last + 1).map((row, at) => {
              const index = place.first + at;
              const shade = lineColour(take, row.id);
              const fill = shade === 'Default' ? 'currentColor' : colour(shade);
              const off = take.offscreen_lines?.includes(row.id);
              const end = index === place.first || index === place.last;
              return (
                <ButtonBase
                  key={row.id}
                  data-cover={`${take.id}:${index}`}
                  tabIndex={row.id === (stop ?? covered[0]) ? 0 : -1}
                  aria-label={`${name}, line ${index + 1}${off ? ', offscreen' : ''}`}
                  title={
                    recording === take.id
                      ? `Click as line ${index + 1} is heard`
                      : `${name}. Double-click to hear line ${index + 1}`
                  }
                  onClick={(e) => {
                    does.pickTake(slate.id, take.id, row.id, e.shiftKey);
                    if (recording === take.id) does.markLine(take.id, row.id);
                  }}
                  onDoubleClick={() => recording !== take.id && does.cueLine(take.id, row.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      own(e);
                      does.pickTake(slate.id, take.id, row.id);
                      (recording === take.id ? does.markLine : does.cueLine)(take.id, row.id);
                    } else if (erase(e.key)) {
                      own(e);
                      does.deleteTake(take.id);
                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      own(e);
                      const next = index + (e.key === 'ArrowUp' ? -1 : 1);
                      e.currentTarget.parentElement
                        ?.querySelector<HTMLElement>(`[data-cover="${take.id}:${next}"]`)
                        ?.focus();
                    }
                  }}
                  sx={{
                    position: 'absolute',
                    left: place.x - 7,
                    top: row.top,
                    width: 14,
                    height: row.height,
                    zIndex: 1,
                    color: 'primary.main',
                    cursor: recording === take.id ? 'crosshair' : 'pointer',
                    ...focusRing,
                  }}
                >
                  {off ? (
                    <Box component="svg" width={8} height={row.height} aria-hidden>
                      <polyline
                        points={zigzag(row.height, 8)}
                        fill="none"
                        stroke={fill}
                        strokeWidth={Math.min(3, thick / 2)}
                      />
                    </Box>
                  ) : (
                    <Box
                      sx={{
                        width: thick,
                        height: 1,
                        bgcolor: fill,
                        border: outline ? `1px solid ${outline}` : 0,
                        borderTopWidth: 0,
                        borderBottomWidth: 0,
                      }}
                    />
                  )}
                  {end && (
                    <Box
                      sx={{
                        position: 'absolute',
                        [index === place.first ? 'top' : 'bottom']: 0,
                        width: size,
                        height: 2,
                        bgcolor: outline ?? fill,
                      }}
                    />
                  )}
                </ButtonBase>
              );
            })}
            {take.marks?.map((mark) => {
              const index = rows.findIndex((r) => r.id === mark.line);
              if (index < place.first || index > place.last) return null;
              const shade = lineColour(take, mark.line);
              const at = formatTime(seconds(mark.source_time));
              return (
                <ButtonBase
                  key={mark.id}
                  draggable
                  data-mark=""
                  aria-label={`Mark, ${name}, line ${index + 1}, at ${at}`}
                  aria-pressed={picked.mark === mark.id}
                  title={`Mark at ${at}. Drag, or Alt with Up and Down, to move it`}
                  onDragStart={(e) =>
                    e.dataTransfer.setData(MARK, JSON.stringify({ take: take.id, mark: mark.id }))
                  }
                  onClick={() => {
                    if (recording === take.id) does.markLine(take.id, mark.line);
                    else does.cueMark(take.id, mark.id, false);
                  }}
                  onDoubleClick={() =>
                    recording !== take.id && does.cueMark(take.id, mark.id, true)
                  }
                  onKeyDown={(e) => {
                    if (erase(e.key)) {
                      own(e);
                      does.deleteMark(take.id, mark.id);
                    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                      own(e);
                      const next = index + (e.key === 'ArrowUp' ? -1 : 1);
                      if (next >= place.first && next <= place.last)
                        does.moveMark(take.id, mark.id, rows[next].id);
                    }
                  }}
                  sx={{
                    position: 'absolute',
                    left: place.x - size / 2,
                    top: rows[index].top + Math.max(0, (rows[index].height - size) / 2),
                    width: size,
                    height: size,
                    zIndex: 2,
                    color: shade === 'Default' ? 'primary.main' : colour(shade),
                    outline: picked.mark === mark.id ? '1px solid currentColor' : 0,
                    ...focusRing,
                  }}
                >
                  {/* Two half-circles, one each side of the line. */}
                  <Box component="svg" width={size} height={size} viewBox="0 0 10 10" aria-hidden>
                    <path
                      d="M4 0.5a4.5 4.5 0 0 0 0 9zM6 0.5a4.5 4.5 0 0 1 0 9z"
                      fill="currentColor"
                    />
                  </Box>
                </ButtonBase>
              );
            })}
          </Box>
        );
      })}
    </Box>
  );
}
