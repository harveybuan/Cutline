// One clip and one transition on a lane. Only those in view are drawn.
import type { Fades } from './pro-timeline-layout';
import type { Switches } from './pro-timeline-view';
import type { Segment, Transition } from './engine-types';

import { memo, useRef, useEffect } from 'react';

import Box from '@mui/material/Box';

import { useAppearance } from 'src/ui/appearance';

import { tint } from 'src/ui/theme';

import { ClipLines } from './pro-timeline-lines';
import { TICKS } from './engine-types';
import { graphOf, readPlayhead } from './engine';
import { useStamp } from './pro-covers';
import { Cover, Pictures } from './pro-timeline-pictures';
import { loudest, waveHeight } from './pro-timeline-wave';
import { toPx, columnsOf, hasEffects } from './pro-timeline-math';

/** The loudest of each file, found once. */
const tops = new WeakMap<Uint8Array, number>();

/** The loudness graph of the visible part of a sound clip. */
function Waveform({
  clip,
  from,
  width,
  scale,
  height,
  boostQuiet,
  dynamic,
}: {
  clip: Segment;
  from: number;
  width: number;
  scale: number;
  height: number;
  boostQuiet: boolean;
  dynamic: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { item, sourceIn, duration, speed, reverse, gainDb } = clip;
  const stamp = useStamp(item);
  // Drawn in the colour of the look.
  const { look: shades } = useAppearance();
  useEffect(() => {
    if (stamp === undefined) return undefined;
    let open = true;
    graphOf(item, stamp)
      .then((graph) => {
        const el = canvas.current;
        const draw = el?.getContext('2d');
        if (!open || !el || !draw) return;
        const columns = columnsOf(
          graph,
          { sourceIn, duration, speed, reverse },
          from,
          width,
          scale
        );
        el.width = width;
        el.height = height;
        draw.fillStyle = getComputedStyle(el).color;
        let peak = tops.get(graph.peaks);
        if (peak === undefined) tops.set(graph.peaks, (peak = loudest(graph.peaks)));
        const look = { peak, gainDb, boostQuiet, dynamic };
        columns.forEach((v, x) => {
          const h = Math.max(1, waveHeight(v, look) * height);
          draw.fillRect(x, (height - h) / 2, 1, h);
        });
      })
      // A file that is gone has no sound to show.
      .catch(() => open && canvas.current?.setAttribute('width', '0'));
    return () => {
      open = false;
    };
  }, [
    item,
    stamp,
    shades,
    sourceIn,
    duration,
    speed,
    reverse,
    gainDb,
    boostQuiet,
    dynamic,
    from,
    width,
    height,
    scale,
  ]);
  return (
    <Box
      component="canvas"
      ref={canvas}
      aria-hidden
      sx={{
        position: 'absolute',
        bottom: 2,
        color: 'text.secondary',
        pointerEvents: 'none',
      }}
      style={{ left: from, width, height }}
    />
  );
}

export const ClipBlock = memo(function ClipBlock({
  clip,
  kind,
  scale,
  selected,
  locked,
  viewFrom,
  viewTo,
  height,
  frame,
  editable,
  linked,
  fades,
  colour,
  show,
  aspect,
}: {
  clip: Segment;
  kind: 'video' | 'audio';
  scale: number;
  selected: boolean;
  locked: boolean;
  /** The visible span in pixels, so the graph is drawn only there. */
  viewFrom: number;
  viewTo: number;
  /** The row's height in pixels. */
  height: number;
  /** Ticks in one frame. */
  frame: number;
  /** The selection tool is on, so lines and fades take the pointer. */
  editable: boolean;
  linked: boolean;
  fades?: Fades;
  /** The shade of its label. */
  colour: string;
  /** What the clips show. */
  show: Switches;
  /** Width over height of the sequence's picture. */
  aspect: number;
}) {
  const left = toPx(clip.start, scale);
  const width = Math.max(2, toPx(clip.duration, scale));
  const speed = Math.round(clip.speed * 100);
  const note = [
    speed !== 100 || clip.reverse ? (clip.reverse ? '-' : '') + speed + '%' : '',
    hasEffects(clip) ? 'fx' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const from = Math.max(0, Math.floor(viewFrom - left));
  const to = Math.min(Math.ceil(width), Math.ceil(viewTo - left), from + 8192);
  const named = kind === 'video' ? show.videoNames : show.audioNames;
  // Without the name's line the picture and the graph have its room.
  const room = named || note ? 22 : 8;
  return (
    <Box
      role="button"
      tabIndex={0}
      data-clip={clip.clip}
      aria-label={clip.name + (note ? ', ' + note : '') + (clip.enabled ? '' : ', disabled')}
      aria-pressed={selected}
      title={clip.name}
      sx={{
        position: 'absolute',
        top: 2,
        bottom: 2,
        overflow: 'hidden',
        borderRadius: 0.5,
        border: '1px solid',
        borderColor: selected ? 'text.primary' : colour,
        boxShadow: selected ? 'inset 0 0 0 1px var(--mui-palette-text-primary)' : 'none',
        backgroundColor: 'background.paper',
        opacity: clip.enabled ? 1 : 0.4,
        cursor: locked ? 'not-allowed' : 'inherit',
      }}
      style={{
        left,
        width,
        backgroundImage: `linear-gradient(${colour}55, ${colour}33)`,
      }}
    >
      {kind === 'audio' && show.waveforms && to > from && (
        <Waveform
          clip={clip}
          from={from}
          width={to - from}
          scale={scale}
          height={Math.max(8, height - room - 2)}
          boostQuiet={show.boostQuiet}
          dynamic={show.dynamic}
        />
      )}
      {kind === 'video' && show.thumbnails && clip.enabled && (
        <Cover item={clip.item} height={Math.max(8, height - room)} />
      )}
      {kind === 'video' && show.thumbnails && clip.enabled && width > 20 && to > from && (
        <Pictures
          clip={clip}
          width={width}
          from={from}
          to={to}
          scale={scale}
          height={Math.max(8, height - room)}
          aspect={aspect}
        />
      )}
      {width > 24 && (named || note) && (
        <Box
          translate="no"
          sx={{
            position: 'relative',
            px: 0.75,
            fontSize: 11,
            fontWeight: 600,
            lineHeight: '16px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            pointerEvents: 'none',
            textShadow: '0 1px 2px var(--mui-palette-background-paper)',
          }}
        >
          {note && (
            <Box component="span" sx={{ mr: 0.75, color: 'primary.main' }}>
              {note}
            </Box>
          )}
          {named && clip.name}
        </Box>
      )}
      {width >= 16 &&
        !locked &&
        (['in', 'out'] as const).map((edge) => (
          <Box
            key={edge}
            data-edge={edge}
            aria-hidden
            sx={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              [edge === 'in' ? 'left' : 'right']: 0,
              width: width < 30 ? 4 : 7,
              cursor: 'ew-resize',
              '&:hover': { bgcolor: 'primary.main', opacity: 0.6 },
            }}
          />
        ))}
      {width >= 60 && to > from && (
        <ClipLines
          clip={clip}
          kind={kind}
          width={width}
          height={height - 6}
          scale={scale}
          frame={frame}
          editable={editable && !locked}
          linked={linked}
          fades={fades}
        />
      )}
    </Box>
  );
});

export const TransitionBlock = memo(function TransitionBlock({
  transition,
  name,
  scale,
  selected,
}: {
  transition: Transition;
  name: string;
  scale: number;
  selected: boolean;
}) {
  return (
    <Box
      role="button"
      tabIndex={0}
      data-transition={transition.id}
      aria-label={name + ' transition, ' + (transition.duration / TICKS).toFixed(2) + ' seconds'}
      aria-pressed={selected}
      title={name}
      sx={(theme) => ({
        position: 'absolute',
        top: 16,
        height: 16,
        zIndex: 2,
        border: '1px solid',
        borderColor: selected ? 'text.primary' : 'primary.main',
        borderRadius: 0.5,
        bgcolor: tint(theme.vars.palette.primary.mainChannel, 0.45),
        cursor: 'grab',
      })}
      style={{
        left: toPx(transition.start, scale),
        width: Math.max(6, toPx(transition.duration, scale)),
      }}
    >
      {(['in', 'out'] as const).map((edge) => (
        <Box
          key={edge}
          data-part={edge}
          aria-hidden
          sx={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            [edge === 'in' ? 'left' : 'right']: 0,
            width: 5,
            maxWidth: '30%',
            cursor: 'ew-resize',
          }}
        />
      ))}
    </Box>
  );
});

/** Seconds, as ticks, of where the playhead is now. */
export const playheadTicks = () => Math.round(readPlayhead() * TICKS);
