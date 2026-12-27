// Timeline coordinates stay in seconds. Freeze the scale during drags to keep the cursor on the grabbed frame.
import type { PointerEvent } from 'react';
import type { EditorClock } from './editor-clock';
import type { Clip, Asset, Project } from '../studio/types';

import { tint as shade } from 'src/ui/theme';
import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Divider from '@mui/material/Divider';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { Waveform } from './editor-waveform';
import { usePosition } from './editor-clock';
import { follow, sounds, partners, pictured } from './editor-links';
import { Tool, mono, Value } from './editor-controls';
import {
  trim,
  snap,
  move,
  mark,
  clamp,
  endOf,
  clipAt,
  canSplit,
  MAX_TRACK,
  MAX_CLIPS,
  clipLabel,
  withClips,
  formatTime,
  projectEnd,
  timelineStep,
} from './editor-timeline';

type Props = {
  clock: EditorClock;
  project: Project;
  selected?: Clip;
  onSelect: (id?: string) => void;
  onChange: (next: Project) => void;
  onDraft: (next?: Project) => void;
  onMark: (side: 'In' | 'Out', time?: number) => void;
  onCut: () => void;
  onTitle: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onMute: (clips: Clip[]) => void;
};

type Gesture = {
  mode: 'move' | 'left' | 'right' | 'In' | 'Out' | 'scrub';
  x: number;
  y: number;
  scroll: number;
  top: number;
  grab: number;
  clip?: Clip;
  original: Project;
  next?: Project;
  scale: number;
  anchors: number[];
};

const LABEL = 129;
const RULER = 35;
const PADDING = 15;

function SplitButton({
  clock,
  project,
  selected,
  onCut,
}: Pick<Props, 'clock' | 'project' | 'selected' | 'onCut'>) {
  const time = usePosition(clock);
  const target = selected ?? clipAt(project.Clips, time);
  return (
    <Tool
      icon="material-symbols:content-cut-rounded"
      label="Split at playhead · S"
      disabled={!target || !canSplit(target, time) || project.Clips.length >= MAX_CLIPS}
      onClick={onCut}
      size={18}
    />
  );
}

function Playhead({
  clock,
  scale,
  viewport,
}: {
  clock: EditorClock;
  scale: number;
  viewport: React.RefObject<HTMLDivElement | null>;
}) {
  const time = usePosition(clock);
  const x = time * scale;
  useEffect(() => {
    const el = viewport.current;
    if (
      el &&
      clock.running() &&
      (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - LABEL - PADDING)
    ) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.1);
    }
  }, [clock, x, viewport]);
  return (
    <Box
      aria-label="Playhead"
      sx={(theme) => ({
        position: 'absolute',
        left: LABEL,
        top: 0,
        bottom: 0,
        zIndex: 7,
        width: 2,
        pointerEvents: 'none',
        bgcolor: 'primary.main',
        willChange: 'transform',
        boxShadow: '0 0 7px ' + shade(theme.vars.palette.primary.mainChannel, 0.25),
        '&::before': {
          content: '""',
          position: 'absolute',
          top: 0,
          left: -5,
          width: 12,
          height: 14,
          clipPath: 'polygon(0% 0%, 100% 0%, 100% 65%, 50% 100%, 0 65%)',
          borderRadius: '2px',
          bgcolor: 'primary.main',
        },
      })}
      style={{ transform: 'translateX(' + x + 'px)' }}
    />
  );
}

function ClipBlock({
  item,
  asset,
  scale,
  active,
  onPick,
}: {
  item: Clip;
  asset?: Asset;
  scale: number;
  active: boolean;
  onPick: () => void;
}) {
  const width = Math.max(3, item.Duration * scale);
  const seen = pictured(item, asset);
  const heard = sounds(item, asset);
  const tint = item.Text ? 'secondary' : seen ? 'info' : 'primary';
  const volume = heard && !!asset?.Peaks.length;
  // A graph is drawn from a file. YouTube gives Cutline none.
  const silent = heard && !!asset?.YouTube && !volume;
  return (
    <Box
      role="button"
      tabIndex={0}
      data-clip={item.Id}
      aria-label={clipLabel(item, asset)}
      aria-pressed={active}
      title={clipLabel(item, asset) + ' · ' + formatTime(item.Duration)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onPick();
        }
      }}
      sx={(theme) => {
        const hue = theme.vars.palette[tint];
        return {
          position: 'absolute',
          top: 4,
          bottom: 4,
          overflow: 'hidden',
          borderRadius: 0.85,
          zIndex: active ? 3 : 1,
          cursor: 'grab',
          color: hue.light,
          backgroundColor: theme.vars.palette.background.paper,
          backgroundImage:
            'linear-gradient(' +
            shade(hue.mainChannel, 0.24) +
            ', ' +
            shade(hue.mainChannel, 0.2) +
            ')',
          border: '1px solid',
          borderColor: active ? 'primary.main' : shade(hue.mainChannel, 0.47),
          boxShadow: active ? 'inset 0 0 0 1px ' + theme.vars.palette.primary.main : 'none',
          '&:hover': { borderColor: hue.light },
          '&:active': { cursor: 'grabbing' },
          '&:hover [data-trim]': { opacity: 1 },
        };
      }}
      style={{ left: item.Start * scale, width }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        sx={{
          height: volume || silent ? 22 : 1,
          px: 1.25,
          pt: volume || silent ? 0.4 : 0,
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <Icon
          width={14}
          icon={
            item.Text
              ? 'material-symbols:title-rounded'
              : seen && asset?.YouTube
                ? 'material-symbols:smart-display-rounded'
                : asset?.Still
                  ? 'material-symbols:image-outline-rounded'
                  : seen
                    ? 'material-symbols:movie-outline-rounded'
                    : 'material-symbols:graphic-eq-rounded'
          }
        />
        <Typography
          variant="caption"
          noWrap
          sx={{ color: 'text.primary', fontWeight: 600, fontSize: 11, flex: 1 }}
        >
          {clipLabel(item, asset)}
        </Typography>
        {width > 160 && (
          <Typography variant="caption" sx={{ fontSize: 10, fontFamily: mono }}>
            {formatTime(item.Duration, 1)}
          </Typography>
        )}
      </Stack>
      {silent && width > 230 && (
        <Typography
          noWrap
          sx={{ px: 1.25, fontSize: 10.5, color: 'text.secondary', pointerEvents: 'none' }}
        >
          The audio graph needs a file of this video
        </Typography>
      )}
      {volume && (
        <Box
          sx={{
            position: 'absolute',
            top: 23,
            bottom: 4,
            left: 1,
            right: 1,
            pointerEvents: 'none',
            opacity: item.Volume ? 0.8 : 0.2,
          }}
        >
          <Waveform asset={asset} clip={item} width={width} />
        </Box>
      )}
      {(['left', 'right'] as const).map((side) => {
        const fade = side === 'left' ? item.FadeIn : item.FadeOut;
        return (
          <Box key={side}>
            {fade > 0 && (
              <Box
                sx={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  [side]: 0,
                  width: fade * scale + 'px',
                  pointerEvents: 'none',
                  bgcolor: 'rgba(0,0,0,0.32)',
                  clipPath:
                    side === 'left'
                      ? 'polygon(0 0,100% 0,0 100%)'
                      : 'polygon(0 0,100% 0,100% 100%)',
                }}
              />
            )}
            {width >= 16 && (
              <Box
                data-trim={side}
                title={side === 'left' ? 'Trim start' : 'Trim end'}
                sx={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  [side]: 0,
                  width: width < 30 ? 4 : 8,
                  cursor: 'ew-resize',
                  opacity: active ? 1 : 0,
                  display: 'grid',
                  placeItems: 'center',
                  color: 'primary.main',
                  '&::before': {
                    content: '""',
                    width: 2,
                    height: 14,
                    borderRadius: 1,
                    bgcolor: 'currentColor',
                  },
                }}
              />
            )}
          </Box>
        );
      })}
    </Box>
  );
}

function RangeControls({
  project,
  clock,
  onChange,
  onMark,
}: Pick<Props, 'project' | 'clock' | 'onChange' | 'onMark'>) {
  const end = projectEnd(project.Clips);
  const finish = project.Out || end;
  const active = Boolean(project.In || project.Out);
  return (
    <Stack direction="row" spacing={0.5} alignItems="center">
      {(['In', 'Out'] as const).map((side) => (
        <Stack key={side} direction="row" alignItems="center">
          <Button
            onClick={() => onMark(side)}
            disabled={!end}
            color="inherit"
            size="small"
            title={'Mark ' + side + ' at playhead · ' + side[0]}
            aria-label={'Mark ' + side}
            sx={{ minWidth: 32, height: 28, fontSize: 12, color: 'text.secondary' }}
          >
            {side}
          </Button>
          <Box sx={{ width: end >= 3600 ? 111 : 89 }}>
            <Value
              label={'Range ' + side}
              disabled={!end}
              value={side === 'In' ? project.In : finish}
              max={end}
              time
              step={0.1}
              onCommit={(t) => onMark(side, t)}
            />
          </Box>
        </Stack>
      ))}
      <Tool
        label="Play selection"
        icon="material-symbols:play-circle-outline-rounded"
        disabled={!end}
        onClick={() => {
          clock.seek(project.In);
          clock.play(finish, project.In);
        }}
      />
      {active && (
        <Typography
          variant="caption"
          color="primary.main"
          sx={{ fontSize: 11, fontFamily: mono, '@media (max-width:1180px)': { display: 'none' } }}
        >
          {formatTime(finish - project.In, 2)}
        </Typography>
      )}
      {active && (
        <Tool
          label="Clear selection"
          icon="material-symbols:close-rounded"
          onClick={() => onChange({ ...project, In: 0, Out: 0 })}
          size={17}
        />
      )}
    </Stack>
  );
}

export function Timeline(props: Props) {
  const { project, selected, clock, onChange, onDraft, onSelect, onRemove, onDuplicate, onTitle } =
    props;
  const viewport = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | undefined>(undefined);
  const [size, resize] = useState({ w: 1100, h: 230 });
  const [zoom, setZoom] = useState(0);
  const [snapping, setSnap] = useState(true);
  const [tracks, setTracks] = useState(3);
  const count = Math.max(tracks, ...project.Clips.map((c) => c.Track + 1));
  const end = projectEnd(project.Clips);
  const contentWidth = Math.max(200, size.w - LABEL - PADDING);
  const fit = contentWidth / (end ? Math.max(4, end * 1.05) : 30);
  const scale = gesture.current?.scale ?? fit * 2 ** zoom;
  const width = Math.max(contentWidth * 2 ** zoom, scale * end);
  const marks = Boolean(project.In || project.Out);
  const row = Math.max(49, (size.h - RULER) / 3);
  const step = timelineStep(scale);
  const ticks = Math.ceil(width / (scale * step));
  const assets = new Map(project.Assets.map((asset) => [asset.Id, asset]));

  useEffect(() => {
    const el = viewport.current;
    if (!el) return undefined;
    const measure = () => resize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = viewport.current;
    if (el && !gesture.current) {
      el.scrollLeft = Math.max(0, clock.read() * scale - contentWidth * 0.4);
    }
  }, [clock, scale, contentWidth]);
  useEffect(() => {
    const el = viewport.current;
    if (el && selected && !gesture.current) {
      const y = (count - 1 - selected.Track) * row;
      if (y < el.scrollTop) el.scrollTop = y;
      if (y + row + RULER > el.scrollTop + el.clientHeight)
        el.scrollTop = y + row + RULER - el.clientHeight;
    }
  }, [count, row, selected]);

  const timeAt = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    return (e.clientX - el.getBoundingClientRect().left + el.scrollLeft - LABEL) / scale;
  };

  const begin = (e: PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target.closest('[data-label]')) return;
    const id = target.closest<HTMLElement>('[data-clip]')?.dataset.clip;
    const edge = target.closest<HTMLElement>('[data-trim]')?.dataset.trim as
      | 'left'
      | 'right'
      | undefined;
    const flag = target.closest<HTMLElement>('[data-mark]')?.dataset.mark as
      | 'In'
      | 'Out'
      | undefined;
    const clip = project.Clips.find((c) => c.Id === id);
    const now = clock.read();
    const at = clamp(timeAt(e), 0, end);
    const anchors = [
      0,
      now,
      ...project.Clips.filter(
        (c) => c.Id !== id && !(clip && partners(project.Clips, clip).includes(c))
      ).flatMap((c) => [c.Start, endOf(c)]),
    ];
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      mode: flag ?? edge ?? (clip ? 'move' : 'scrub'),
      clip,
      x: e.clientX,
      y: e.clientY,
      scroll: e.currentTarget.scrollLeft,
      top: e.currentTarget.scrollTop,
      grab: clip ? clamp(at - clip.Start, 0, clip.Duration) : 0,
      original: project,
      scale,
      anchors,
    };
    if (clip) onSelect(clip.Id);
    else if (!flag && !target.closest('[data-ruler]')) onSelect(undefined);
    clock.seek(clip && edge ? (edge === 'left' ? clip.Start : endOf(clip)) : at);
  };

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const state = gesture.current;
    if (!state) return;
    const { mode, clip, original, anchors, grab } = state;
    const delta = (e.clientX - state.x + e.currentTarget.scrollLeft - state.scroll) / state.scale;
    const vertical = e.clientY - state.y + e.currentTarget.scrollTop - state.top;
    if (mode === 'scrub') {
      clock.seek(clamp(timeAt(e), 0, end));
      return;
    }
    if (!state.next && Math.hypot(delta * state.scale, vertical) < 3) return;
    const threshold = snapping && !e.shiftKey ? 7 / state.scale : 0;
    if (mode === 'In' || mode === 'Out') {
      const range = mark(original, mode, snap(timeAt(e), anchors, threshold), end);
      state.next = { ...original, ...range };
      clock.seek(range[mode]);
    } else if (clip) {
      const start = mode === 'left' ? clip.Start : endOf(clip);
      const item =
        mode === 'move'
          ? move(
              clip,
              clip.Start + delta,
              clamp(clip.Track - Math.round(vertical / row), 0, count - 1),
              anchors,
              threshold
            )
          : trim(
              clip,
              mode,
              snap(start + delta, anchors, threshold) - start,
              assets.get(clip.AssetId)
            );
      state.next = withClips(original, follow(original.Clips, item));
      clock.seek(
        mode === 'move'
          ? item.Start + grab
          : mode === 'left'
            ? item.Start
            : Math.max(item.Start, endOf(item) - 0.001)
      );
    }
    onDraft(state.next);
  };
  const finish = (cancel: boolean) => {
    const result = gesture.current?.next;
    gesture.current = undefined;
    if (cancel) {
      onDraft(undefined);
      clock.seek(Math.min(clock.read(), end));
    } else if (result) onChange(result);
  };

  return (
    <Stack component="section" aria-label="Timeline" sx={{ gridColumn: '1/-1' }}>
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{
          // Beside a wide terminal the controls take a second row.
          minHeight: 48,
          flexWrap: 'wrap',
          columnGap: 1,
          flexShrink: 0,
          px: 1.5,
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Stack direction="row" alignItems="center" spacing={0.5}>
          <Typography component="h2" variant="subtitle2" sx={{ fontSize: 13, pl: 0.5, pr: 1.75 }}>
            Timeline
          </Typography>
          <Divider orientation="vertical" flexItem sx={{ height: 20, alignSelf: 'center' }} />
          <SplitButton {...props} />
          <Tool
            label="Duplicate clip · D"
            disabled={!selected}
            icon="material-symbols:content-copy-rounded"
            onClick={onDuplicate}
            size={17}
          />
          <Tool
            label="Delete clip · Delete"
            disabled={!selected}
            icon="material-symbols:delete-outline-rounded"
            onClick={onRemove}
          />
          <Button
            startIcon={<Icon icon="material-symbols:title-rounded" width={18} />}
            color="inherit"
            size="small"
            title="Add title · T"
            onClick={onTitle}
            sx={{ fontSize: 12, minWidth: 60 }}
          >
            Title
          </Button>
        </Stack>
        <RangeControls {...props} />
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Tool
            label="Snap to edges · Hold Shift to bypass"
            active={snapping}
            icon="material-symbols:align-horizontal-center-rounded"
            onClick={() => setSnap((v) => !v)}
          />
          <Divider orientation="vertical" flexItem sx={{ height: 20, alignSelf: 'center' }} />
          <Tool
            label="Zoom out"
            icon="material-symbols:remove-rounded"
            disabled={zoom === 0}
            onClick={() => setZoom((n) => Math.max(0, n - 0.5))}
          />
          <Slider
            size="small"
            aria-label="Timeline zoom"
            sx={{ width: 'clamp(64px,7vw,140px)', '& .MuiSlider-thumb': { width: 11, height: 11 } }}
            step={0.1}
            min={0}
            max={7}
            value={zoom}
            onChange={(_, n) => setZoom(n as number)}
          />
          <Tool
            label="Zoom in"
            icon="material-symbols:add-rounded"
            disabled={zoom === 7}
            onClick={() => setZoom((n) => Math.min(7, n + 0.5))}
          />
          <Tool
            label="Fit timeline"
            icon="material-symbols:fit-screen-rounded"
            onClick={() => setZoom(0)}
          />
        </Stack>
      </Stack>
      <Box
        ref={viewport}
        onPointerDown={begin}
        onPointerMove={drag}
        onPointerUp={() => finish(false)}
        onPointerCancel={() => finish(true)}
        sx={{
          flex: 1,
          overflow: 'auto',
          position: 'relative',
          touchAction: 'none',
          bgcolor: 'background.default',
        }}
      >
        <Box sx={{ minHeight: 1, position: 'relative', width: width + LABEL + PADDING }}>
          <Stack
            direction="row"
            data-ruler=""
            sx={{
              height: RULER,
              position: 'sticky',
              top: 0,
              zIndex: 6,
              bgcolor: 'background.paper',
              borderBottom: '1px solid',
              borderColor: 'divider',
            }}
          >
            <Stack
              data-label=""
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              sx={{
                position: 'sticky',
                left: 0,
                zIndex: 8,
                pl: 2,
                pr: 1,
                width: LABEL,
                flexShrink: 0,
                bgcolor: 'background.paper',
                borderRight: '1px solid',
                borderColor: 'divider',
              }}
            >
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                Tracks
              </Typography>
              <Tool
                label="Add track"
                icon="material-symbols:add-rounded"
                size={17}
                disabled={count > MAX_TRACK}
                onClick={() => {
                  setTracks(count + 1);
                  if (viewport.current) viewport.current.scrollTop = 0;
                }}
              />
            </Stack>
            <Box
              sx={(theme) => ({
                position: 'relative',
                flex: 1,
                cursor: 'ew-resize',
                overflow: 'hidden',
                backgroundImage:
                  'linear-gradient(to right,' +
                  theme.vars.palette.divider +
                  ' 1px, transparent 1px)',
                backgroundSize: (scale * step) / 5 + 'px 6px',
                backgroundPosition: '0 bottom',
                backgroundRepeat: 'repeat-x',
              })}
            >
              {Array.from({ length: ticks }, (_, i) => (
                <Box
                  key={i}
                  sx={{
                    position: 'absolute',
                    top: 5,
                    left: i * step * scale,
                    bottom: 0,
                    pl: 0.75,
                    fontFamily: mono,
                    fontSize: 10.5,
                    color: 'text.secondary',
                    whiteSpace: 'nowrap',
                    '&::before': {
                      content: '""',
                      position: 'absolute',
                      left: 0,
                      bottom: 0,
                      height: 11,
                      width: '1px',
                      bgcolor: 'text.disabled',
                    },
                  }}
                >
                  {formatTime(i * step, step < 1 ? 1 : 0)}
                </Box>
              ))}
              {marks &&
                (['In', 'Out'] as const).map((side) => (
                  <Box
                    key={side}
                    data-mark={side}
                    title={'Drag range ' + side}
                    sx={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      width: 11,
                      left:
                        (side === 'In' ? project.In : project.Out || end) * scale -
                        (side === 'In' ? 0 : 10),
                      cursor: 'ew-resize',
                      borderColor: 'primary.main',
                      bgcolor: 'primary.main',
                      clipPath:
                        side === 'In'
                          ? 'polygon(0 0,100% 0,2px 10px,2px 100%,0 100%)'
                          : 'polygon(0 0,100% 0,100% 100%,calc(100% - 2px) 100%,calc(100% - 2px) 10px)',
                    }}
                  />
                ))}
            </Box>
          </Stack>
          {Array.from({ length: count }, (_, i) => {
            const track = count - 1 - i;
            const items = project.Clips.filter((c) => c.Track === track);
            const sounding = items.filter((c) => sounds(c, assets.get(c.AssetId)));
            const muted = sounding.length > 0 && sounding.every((c) => !c.Volume);
            const video = items.some((c) => pictured(c, assets.get(c.AssetId)));
            const type = items.length
              ? video
                ? 'Video'
                : items.some((c) => c.Text)
                  ? 'Title'
                  : 'Audio'
              : 'Track';
            return (
              <Stack
                direction="row"
                key={track}
                sx={{ height: row, borderBottom: '1px solid', borderColor: 'divider' }}
              >
                <Stack
                  data-label=""
                  direction="row"
                  alignItems="center"
                  sx={{
                    position: 'sticky',
                    left: 0,
                    zIndex: 5,
                    width: LABEL,
                    pl: 1.5,
                    pr: 0.5,
                    bgcolor: 'background.paper',
                    borderRight: '1px solid',
                    borderColor: 'divider',
                    gap: 0.75,
                  }}
                >
                  <Icon
                    icon={
                      type === 'Title'
                        ? 'material-symbols:title-rounded'
                        : type === 'Video'
                          ? 'material-symbols:movie-outline-rounded'
                          : type === 'Audio'
                            ? 'material-symbols:graphic-eq-rounded'
                            : 'material-symbols:layers-outline-rounded'
                    }
                    width={16}
                    sx={{ color: selected?.Track === track ? 'primary.main' : 'text.secondary' }}
                  />
                  <Typography
                    variant="caption"
                    noWrap
                    sx={{
                      fontSize: 11.5,
                      flex: 1,
                      fontWeight: 550,
                      color: selected?.Track === track ? 'primary.main' : 'text.secondary',
                    }}
                  >
                    {type} {track + 1}
                  </Typography>
                  {!!sounding.length && (
                    <Tool
                      label={(muted ? 'Unmute' : 'Mute') + ' track ' + (track + 1)}
                      icon={
                        muted
                          ? 'material-symbols:volume-off-rounded'
                          : 'material-symbols:volume-up-rounded'
                      }
                      size={15}
                      onClick={() => props.onMute(sounding)}
                    />
                  )}
                </Stack>
                <Box
                  data-editor-lane={track}
                  data-pixels={scale}
                  sx={(theme) => ({
                    position: 'relative',
                    flex: 1,
                    backgroundImage:
                      'linear-gradient(to right, ' +
                      shade(theme.vars.palette.text.secondaryChannel, 0.075) +
                      ' 1px, transparent 1px)',
                    backgroundSize: step * scale + 'px 100%',
                    bgcolor: selected?.Track === track ? 'action.hover' : 'transparent',
                  })}
                >
                  {marks && (
                    <Box
                      sx={(theme) => ({
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        left: scale * project.In,
                        width: scale * ((project.Out || end) - project.In) + 'px',
                        bgcolor: shade(theme.vars.palette.primary.mainChannel, 0.055),
                        pointerEvents: 'none',
                      })}
                    />
                  )}
                  {!end && track === 1 && (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{
                        position: 'absolute',
                        top: '50%',
                        left: '50%',
                        transform: 'translate(-50%,-50%)',
                        fontSize: 12,
                      }}
                    >
                      Import media or add a title to start the timeline
                    </Typography>
                  )}
                  {items.map((c) => (
                    <ClipBlock
                      key={c.Id}
                      item={c}
                      asset={assets.get(c.AssetId)}
                      active={selected?.Id === c.Id}
                      scale={scale}
                      onPick={() => {
                        onSelect(c.Id);
                        clock.seek(c.Start);
                      }}
                    />
                  ))}
                </Box>
              </Stack>
            );
          })}
          <Playhead clock={clock} viewport={viewport} scale={scale} />
        </Box>
      </Box>
    </Stack>
  );
}
