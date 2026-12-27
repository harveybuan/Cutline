// The fixed parts around the lanes: ruler, markers, track headers and the playhead.
import type { ReactNode, RefObject, PointerEvent as ReactPointerEvent } from 'react';
import type { Row } from './pro-timeline-math';
import type { Segment, Sequence } from './engine-types';

import { useEffect } from 'react';

import Box from '@mui/material/Box';

import { Icon, type IconName } from 'src/ui/icon';

import { run, usePlayhead } from './engine';
import { dragBy } from './pro-timeline-pointer';
import { HEIGHT, trackHeight } from './pro-timeline-layout';
import { mono } from '../editor/editor-controls';
import { toPx, frameOf, timecode, rulerStep } from './pro-timeline-math';

export const LABEL = 208;
export const RULER = 34;

export type EditPoint = { clip: number; out: boolean; kind: 'trim' | 'ripple' | 'roll' };
export type CaptionTrack = {
  id: number;
  label: string;
  name: string;
  enabled: boolean;
  locked: boolean;
  syncLock: boolean;
  captions: { id: number; start: number; end: number; text: string }[];
};

export function Ruler({
  sequence,
  scale,
  width,
  from,
  to,
  marker,
  children,
}: {
  sequence: Sequence;
  scale: number;
  width: number;
  /** The visible span in ticks. */
  from: number;
  to: number;
  /** A marker being dragged and where it is now. */
  marker?: { id: number; start: number };
  /** The bars and handles drawn over the ruler. */
  children?: ReactNode;
}) {
  const rate = sequence.settings.frame_rate;
  const step = rulerStep(scale, rate);
  const marks = [];
  for (let n = Math.max(0, Math.floor(from / step)); n * step <= to; n++) marks.push(n * step);
  const marked = sequence.in !== null || sequence.out !== null;
  const rangeFrom = sequence.in ?? 0;
  // The Out point names the last frame inside the range.
  const rangeTo = sequence.out === null ? sequence.duration : sequence.out + frameOf(rate);
  return (
    <Box
      data-ruler
      role="group"
      aria-label="Timeline ruler"
      sx={{ position: 'relative', height: RULER, cursor: 'text', overflow: 'hidden' }}
      style={{ width }}
    >
      {marks.map((t) => (
        <Box
          key={t}
          sx={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            pl: 0.5,
            borderLeft: '1px solid',
            borderColor: 'divider',
            fontFamily: mono,
            fontSize: 10,
            color: 'text.secondary',
            pointerEvents: 'none',
          }}
          style={{ left: toPx(t, scale) }}
        >
          {timecode(t, rate)}
        </Box>
      ))}
      {marked && (
        <Box
          aria-label="In to Out range"
          sx={{
            position: 'absolute',
            bottom: 0,
            height: 5,
            bgcolor: 'primary.main',
            opacity: 0.7,
            pointerEvents: 'none',
          }}
          style={{ left: toPx(rangeFrom, scale), width: toPx(rangeTo - rangeFrom, scale) }}
        />
      )}
      {sequence.markers.map((m) => {
        const start = marker?.id === m.id ? marker.start : m.start;
        if (start > to || start + m.duration < from) return null;
        return (
          <Box
            key={m.id}
            role="button"
            tabIndex={0}
            data-marker={m.id}
            aria-label={'Marker ' + (m.name || timecode(m.start, rate))}
            title={[m.name, m.comment].filter(Boolean).join(' · ') || 'Marker'}
            sx={{
              position: 'absolute',
              top: 18,
              height: 10,
              minWidth: 8,
              borderRadius: '3px 3px 50% 50%',
              cursor: 'grab',
            }}
            style={{
              left: toPx(start, scale) - 4,
              width: toPx(m.duration, scale) + 8,
              backgroundColor: m.color.toLowerCase(),
            }}
          />
        );
      })}
      {children}
    </Box>
  );
}

/** The lower edge of a header, to make the track taller or shorter. */
function Resize({
  label,
  height,
  onHeight,
}: {
  label: string;
  height: number;
  onHeight: (height: number) => void;
}) {
  return (
    <Box
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={'Height of ' + label}
      aria-valuenow={height}
      aria-valuemin={HEIGHT.low}
      aria-valuemax={HEIGHT.high}
      onPointerDown={(e: ReactPointerEvent) =>
        dragBy(e, {
          move: ({ dy }) => onHeight(trackHeight(height + dy)),
          done: () => {},
          cancel: () => onHeight(height),
        })
      }
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        onHeight(trackHeight(height + (e.key === 'ArrowDown' ? 8 : -8)));
      }}
      sx={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: 5,
        cursor: 'ns-resize',
        '&:hover, &:focus-visible': { bgcolor: 'primary.main', opacity: 0.6 },
      }}
    />
  );
}

function Toggle({
  label,
  icon,
  on,
  onClick,
}: {
  label: string;
  icon: IconName;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <Box
      component="button"
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      sx={{
        display: 'grid',
        placeItems: 'center',
        width: 22,
        height: 22,
        p: 0,
        border: 0,
        borderRadius: 0.5,
        cursor: 'pointer',
        bgcolor: on ? 'action.selected' : 'transparent',
        color: on ? 'primary.main' : 'text.secondary',
      }}
    >
      <Icon icon={icon} width={14} />
    </Box>
  );
}

export function Header({
  row,
  caption,
  targeted,
  automation,
  onAutomation,
  onHeight,
}: {
  row: Row;
  caption?: CaptionTrack;
  targeted: boolean;
  /** This audio track shows its automation. */
  automation: boolean;
  onAutomation: (track: number) => void;
  onHeight: (track: number, height: number) => void;
}) {
  const short =
    { video: 'V', audio: 'A', caption: 'C', new: '', auto: '' }[row.kind] + (row.index + 1);
  const track = row.track;
  const set = (change: Record<string, unknown>) =>
    void run(caption ? 'captions.setTrack' : 'timeline.setTrack', {
      track: caption?.id ?? track?.id,
      ...change,
    });
  const locked = caption?.locked ?? track?.locked ?? false;
  const sync = caption?.syncLock ?? track?.syncLock ?? false;
  const enabled = caption?.enabled ?? track?.enabled ?? true;
  return (
    <Box
      sx={{
        position: 'sticky',
        left: 0,
        zIndex: 5,
        display: 'flex',
        alignItems: 'center',
        gap: 0.25,
        flexShrink: 0,
        pl: 1,
        pr: 0.5,
        bgcolor: 'background.paper',
        borderRight: '1px solid',
        borderBottom: '1px solid',
        borderColor: 'divider',
      }}
      style={{ width: LABEL, height: row.height }}
    >
      {row.kind !== 'new' && (
        <>
          {track && (
            <Box
              component="button"
              type="button"
              title={'Target ' + short}
              aria-label={'Target ' + short}
              aria-pressed={targeted}
              onClick={() =>
                void run('timeline.setTargeting', { track: track.id, targeted: !targeted })
              }
              sx={{
                width: 26,
                height: 22,
                p: 0,
                border: '1px solid',
                borderColor: targeted ? 'primary.main' : 'divider',
                borderRadius: 0.5,
                cursor: 'pointer',
                bgcolor: 'transparent',
                color: targeted ? 'primary.main' : 'text.secondary',
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {short}
            </Box>
          )}
          <Box
            translate="no"
            title={caption?.name ?? track?.name}
            sx={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: 11,
              pl: 0.5,
            }}
          >
            {caption ? short + ' ' + caption.name : track?.name}
          </Box>
          <Toggle
            label={(locked ? 'Unlock ' : 'Lock ') + short}
            icon={
              locked
                ? 'material-symbols:lock-outline'
                : 'material-symbols:lock-open-outline-rounded'
            }
            on={locked}
            onClick={() => set({ locked: !locked })}
          />
          <Toggle
            label={'Sync lock ' + short}
            icon="material-symbols:sync-lock-rounded"
            on={sync}
            onClick={() => set({ syncLock: !sync })}
          />
          {row.kind === 'audio' ? (
            <>
              <Toggle
                label={(automation ? 'Hide' : 'Show') + ' automation of ' + short}
                icon="material-symbols:tune-rounded"
                on={automation}
                onClick={() => track && onAutomation(track.id)}
              />
              <Toggle
                label={'Mute ' + short}
                icon={
                  track?.muted
                    ? 'material-symbols:volume-off-outline-rounded'
                    : 'material-symbols:volume-up-outline-rounded'
                }
                on={!!track?.muted}
                onClick={() => set({ muted: !track?.muted })}
              />
              <Toggle
                label={'Solo ' + short}
                icon="material-symbols:headphones-outline-rounded"
                on={!!track?.solo}
                onClick={() => set({ solo: !track?.solo })}
              />
            </>
          ) : (
            <Toggle
              label={(enabled ? 'Hide ' : 'Show ') + short}
              icon={
                enabled
                  ? 'material-symbols:visibility-outline-rounded'
                  : 'material-symbols:visibility-off-outline-rounded'
              }
              on={!enabled}
              onClick={() => set({ enabled: !enabled })}
            />
          )}
          {track && (
            <Resize label={short} height={row.height} onHeight={(h) => onHeight(track.id, h)} />
          )}
        </>
      )}
    </Box>
  );
}

/** The picked side of a cut. A roll holds both sides, the others only the clip's own. */
export function EditPointMark({
  clip,
  point,
  scale,
}: {
  clip: Segment;
  point: EditPoint;
  scale: number;
}) {
  const roll = point.kind === 'roll';
  const at = point.out ? clip.start + clip.duration : clip.start;
  return (
    <Box
      role="img"
      aria-label={`Selected ${point.kind} point of ${clip.name}`}
      sx={{
        position: 'absolute',
        top: 1,
        bottom: 1,
        width: 8,
        zIndex: 3,
        pointerEvents: 'none',
        border: '2px solid',
        borderColor: point.kind === 'trim' ? 'error.main' : 'warning.main',
        borderLeftWidth: point.out && !roll ? 0 : 2,
        borderRightWidth: !point.out && !roll ? 0 : 2,
      }}
      style={{ left: toPx(at, scale) - (roll ? 4 : point.out ? 8 : 0) }}
    />
  );
}

/** Drawn on its own so the clips stay still while the time runs. */
export function Playhead({
  scale,
  playing,
  viewport,
}: {
  scale: number;
  playing: boolean;
  viewport: RefObject<HTMLDivElement | null>;
}) {
  const time = usePlayhead();
  const x = time * scale;
  useEffect(() => {
    const el = viewport.current;
    if (!el || !playing) return;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - LABEL - 20)
      el.scrollLeft = Math.max(0, x - (el.clientWidth - LABEL) * 0.1);
  }, [x, playing, viewport]);
  return (
    <Box
      aria-hidden
      sx={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: LABEL,
        width: 2,
        ml: '-1px',
        zIndex: 4,
        pointerEvents: 'none',
        bgcolor: 'primary.main',
      }}
      style={{ transform: `translateX(${x}px)` }}
    />
  );
}
