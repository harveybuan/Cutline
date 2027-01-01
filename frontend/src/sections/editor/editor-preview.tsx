// Composite live native media layers in the same order and output coordinates as export.
import type { ReactNode, PointerEvent } from 'react';
import type { EditorClock } from './editor-clock';
import type { Clip, Asset, Project } from '../studio/types';

import { createPortal } from 'react-dom';
import { tint } from 'src/ui/theme';
import { useRef, useMemo, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { pose } from './editor-motion';
import { upcoming } from './editor-cues';
import { sounds, loudness, partners, pictured } from './editor-links';
import { Tool, mono, Value } from './editor-controls';
import { RawVideo } from '../discovery/view/raw-video';
import { usePlaying, usePosition } from './editor-clock';
import { around, placed, visiblePart } from './editor-hole';
import { BrowserTools } from '../discovery/view/youtube-browser';
import { FPS, clamp, alpha, endOf, formatTime, projectEnd } from './editor-timeline';

/** The one stage shows either YouTube or the edit. */
export type Mode = 'youtube' | 'edit';

/** Why an original cannot be seen. Trying again is offered when it can help. */
export type Notice = (assetId: string) => { text: string; retry?: () => void } | undefined;

type Props = {
  project: Project;
  selected?: Clip;
  clock: EditorClock;
  mediaUrl: (id: string) => string;
  notice?: Notice;
  onToggle: () => void;
  onSeek: (n: number) => void;
  onRelink?: (id: string) => void;
  onSelect: (id: string) => void;
  onClip: (clip: Clip, transient?: boolean) => void;
  onImport: () => void;
  onDiscover: () => void;
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** YouTube, shown on this same stage while the mode says so. */
  browser: ReactNode;
};

type Size = { Width: number; Height: number };
type LayerProps = {
  clock: EditorClock;
  clip: Clip;
  asset?: Asset;
  canvas: Size;
  url: string;
  scale: number;
  time: number;
  playing: boolean;
  notice?: ReturnType<Notice>;
  onRelink?: (id: string) => void;
  /** The clip's real video shows through from behind, so its cover steps aside. */
  live: boolean;
};

/** A YouTube clip in the edit: its cover picture and where in the video it is. */
function Cover({
  clip,
  asset,
  canvas,
  time,
  opacity,
  visible,
  live,
}: {
  clip: Clip;
  asset: Asset;
  canvas: Size;
  time: number;
  opacity: number;
  visible: boolean;
  live: boolean;
}) {
  const [sharp, setSharp] = useState(true);
  const shape = asset.Width / asset.Height / (canvas.Width / canvas.Height);
  const path = 'https://i.ytimg.com/vi/' + asset.YouTube;
  return (
    <div
      data-layer={clip.Id}
      style={{
        position: 'absolute',
        left: clip.X * 100 + '%',
        top: clip.Y * 100 + '%',
        width: clip.Scale * Math.min(1, shape) * 100 + '%',
        height: clip.Scale * Math.min(1, 1 / shape) * 100 + '%',
        transform: 'translate(-50%,-50%)',
        overflow: 'hidden',
        containerType: 'inline-size',
        // Over the real video this is only a handle to drag, and darkens it as it fades.
        background: live ? '#000' : '#1C2026',
        opacity: live ? 1 - opacity : opacity,
        pointerEvents: visible ? 'auto' : 'none',
        cursor: 'move',
        touchAction: 'none',
      }}
    >
      {!live && (
        <>
          <img
            src={path + (sharp ? '/maxresdefault.jpg' : '/mqdefault.jpg')}
            alt=""
            draggable={false}
            // A video without a large cover answers with a tiny grey one.
            onLoad={(e) => sharp && e.currentTarget.naturalWidth < 200 && setSharp(false)}
            onError={() => setSharp(false)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }}
          />
          <span
            style={{
              position: 'absolute',
              right: '2cqw',
              bottom: '2cqw',
              padding: '0.2em 0.5em',
              borderRadius: '0.3em',
              font: '600 max(9px, 3cqw) ' + mono,
              color: '#fff',
              background: 'rgba(0,0,0,0.65)',
              pointerEvents: 'none',
            }}
          >
            {formatTime(Math.max(0, time - (asset.Shift ?? 0)), 1)}
          </span>
        </>
      )}
    </div>
  );
}

function Layer({
  clock,
  clip,
  asset,
  canvas,
  url,
  scale,
  time,
  playing,
  live,
  notice,
  onRelink,
}: LayerProps) {
  const media = useRef<HTMLVideoElement>(null);
  const gain = useRef<GainNode | undefined>(undefined);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const visible = time >= clip.Start && time < endOf(clip);
  const opacity = alpha(clip, time);
  const shouldPlay = visible && playing;
  const target = clip.Offset + clamp(time - clip.Start, 0, clip.Duration);
  const seen = pictured(clip, asset);
  const volume = sounds(clip, asset) ? opacity * clip.Volume : 0;

  useEffect(() => {
    const el = media.current;
    return () => {
      el?.pause();
      gain.current?.disconnect();
      gain.current = undefined;
    };
  }, []);

  useEffect(() => {
    const el = media.current;
    if (!el || !url) return undefined;
    // Avoid resetting the decoder on every tick. Only resync on seek, a cut or sustained drift.
    const sync = () => {
      if (
        el.readyState >= 1 &&
        (!shouldPlay || !el.seeking) &&
        Math.abs(el.currentTime - target) > (shouldPlay ? 0.12 : 0.001)
      ) {
        el.currentTime = target;
      }
      const ctx = clock.context();
      if (ctx && volume > 1 && !gain.current && !retry) {
        const amp = ctx.createGain();
        ctx.createMediaElementSource(el).connect(amp);
        amp.connect(ctx.destination);
        gain.current = amp;
      }
      if (gain.current) gain.current.gain.value = volume;
      el.volume = gain.current ? 1 : clamp(volume);
      el.muted = !volume;
      if (!shouldPlay) el.pause();
      else if (el.paused && !error) {
        void el.play().catch((reason) => {
          if (reason.name !== 'AbortError' && el === media.current)
            setError('Playback unavailable');
        });
      }
    };
    sync();
    el.addEventListener('loadedmetadata', sync);
    return () => el.removeEventListener('loadedmetadata', sync);
  }, [target, shouldPlay, clock, url, volume, error, retry]);

  if (clip.Text)
    return (
      <div
        data-layer={clip.Id}
        style={{
          position: 'absolute',
          top: clip.Y * 100 + '%',
          left: clip.X * 100 + '%',
          transform: 'translate(-50%,-50%)',
          color: clip.Color,
          fontFamily: '"Helvetica Neue", Helvetica, sans-serif',
          fontSize: clip.FontSize * scale,
          fontWeight: 700,
          lineHeight: 1.2,
          textAlign: 'center',
          whiteSpace: 'pre',
          opacity,
          pointerEvents: visible ? 'auto' : 'none',
          cursor: 'move',
          touchAction: 'none',
        }}
      >
        {clip.Text}
      </div>
    );
  // The view behind the page plays the sound of a YouTube clip.
  if (asset?.YouTube && !url && !seen) return null;
  if (asset?.YouTube && !url)
    return (
      <Cover
        clip={clip}
        asset={asset}
        canvas={canvas}
        time={target}
        opacity={opacity}
        visible={visible}
        live={live}
      />
    );
  if (!url || error || notice)
    return visible && (seen || !clip.Part) ? (
      <Stack
        alignItems="center"
        spacing={1}
        sx={{
          position: 'absolute',
          inset: 0,
          justifyContent: 'center',
          bgcolor: 'background.default',
        }}
      >
        <Icon icon="material-symbols:link-off-rounded" width={26} sx={{ color: 'warning.main' }} />
        <Typography variant="body2" sx={{ maxWidth: 420, textAlign: 'center', px: 2 }}>
          {notice?.text || error || 'Original offline'}
        </Typography>
        <Typography translate="no" variant="caption" color="text.secondary">
          {asset?.Name}
        </Typography>
        {notice?.retry && (
          <Button size="small" onClick={notice.retry}>
            Try again
          </Button>
        )}
        {onRelink && !notice && (
          <Button size="small" onClick={() => onRelink(clip.AssetId)}>
            Reconnect original
          </Button>
        )}
      </Stack>
    ) : null;

  if (asset?.Still)
    return (
      <img
        src={url}
        alt=""
        draggable={false}
        data-layer={clip.Id}
        onError={() => setError('Cannot show this picture')}
        style={{
          position: 'absolute',
          objectFit: 'contain',
          left: clip.X * 100 + '%',
          top: clip.Y * 100 + '%',
          width: '100%',
          height: '100%',
          transform: 'translate(-50%,-50%) scale(' + clip.Scale + ')',
          opacity,
          pointerEvents: visible ? 'auto' : 'none',
          cursor: 'move',
          touchAction: 'none',
        }}
      />
    );
  return (
    <video
      key={String(retry)}
      ref={media}
      crossOrigin={retry ? undefined : 'anonymous'}
      src={url}
      playsInline
      preload="auto"
      data-layer={seen ? clip.Id : undefined}
      onError={() => {
        if (!retry) setRetry(true);
        else setError('The original cannot be read. Check that its drive is connected.');
      }}
      style={{
        position: 'absolute',
        objectFit: 'contain',
        left: clip.X * 100 + '%',
        top: clip.Y * 100 + '%',
        width: '100%',
        height: '100%',
        transform: 'translate(-50%,-50%) scale(' + clip.Scale + ')',
        opacity: seen ? opacity : 0,
        pointerEvents: seen && visible ? 'auto' : 'none',
        cursor: 'move',
        touchAction: 'none',
        background: 'transparent',
      }}
    />
  );
}

function Composition({
  project,
  clock,
  mediaUrl,
  onSelect,
  onClip,
  notice,
  onRelink,
  raised,
}: Props & { raised: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState({ left: 0, top: 0 });
  const [live, setLive] = useState(false);
  const drag = useRef<{ clip: Clip; x: number; y: number; next?: Clip } | undefined>(undefined);
  const [scale, resize] = useState(0);
  const playing = usePlaying(clock);
  const position = usePosition(clock);
  const layers = useMemo(() => [...project.Clips].sort((a, b) => a.Track - b.Track), [project]);
  const end = useMemo(() => projectEnd(layers), [layers]);
  const time = Math.min(position, Math.max(0, end - 0.001));
  const sources = useMemo(
    () => new Map(project.Assets.map((asset) => [asset.Id, { asset, url: mediaUrl(asset.Id) }])),
    [project.Assets, mediaUrl]
  );
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const rect = entry.contentRect;
      resize(Math.min(rect.width / project.Width, rect.height / project.Height));
    });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, [project.Height, project.Width]);

  // The picture is drawn above the page rather than in it, so that a clear area can be cut in the
  // page without cutting the titles too. Keep it over its slot.
  useEffect(() => {
    const follow = () => {
      const at = slot.current?.getBoundingClientRect();
      if (at)
        setSpot((old) =>
          old.left === at.left && old.top === at.top ? old : { left: at.left, top: at.top }
        );
    };
    follow();
    const timer = setInterval(follow, 120);
    return () => clearInterval(timer);
  }, [scale]);
  const isTube = (c: Clip) => !!sources.get(c.AssetId)?.asset.YouTube && !mediaUrl(c.AssetId);
  const under = (c: Clip) => time >= c.Start && time < endOf(c);
  const tube = layers.findLast((c) => isTube(c) && c.Part !== 'audio' && under(c));
  // Sound whose picture is gone still plays, only unseen.
  const heard = tube ?? layers.findLast((c) => isTube(c) && c.Part === 'audio' && under(c));
  const tubeAsset = tube && sources.get(tube.AssetId)?.asset;
  const whole = tube && tubeAsset && placed(tube, tubeAsset, project);
  const hole = live && whole ? visiblePart(whole) : undefined;
  const [wide, high] = [scale * project.Width, scale * project.Height];
  const cut = hole && around(hole, '%');
  const coming = upcoming(
    layers.filter((c) => isTube(c) && (c.Part !== 'audio' || !partners(project.Clips, c).length)),
    heard,
    time
  );
  /** A YouTube clip with its place on the page. */
  const showing = (clip?: Clip) => {
    const asset = clip && sources.get(clip.AssetId)?.asset;
    if (!asset || !wide) return undefined;
    const box = placed(clip, asset, project);
    const area = {
      left: spot.left + box.left * wide,
      top: spot.top + box.top * high,
      width: box.width * wide,
      height: box.height * high,
    };
    const volume = (at: number) => loudness(project.Clips, clip, (c) => alpha(c, at));
    return { clip, asset, area, volume };
  };
  const pageCut =
    hole &&
    around(
      {
        left: spot.left + hole.left * wide,
        top: spot.top + hole.top * high,
        width: hole.width * wide,
        height: hole.height * high,
      },
      'px'
    );
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('[data-app]');
    if (!page || !pageCut) return undefined;
    page.style.clipPath = pageCut;
    const under = [document.documentElement, document.body];
    under.forEach((el) => el.style.setProperty('background', 'transparent', 'important'));
    return () => {
      page.style.clipPath = '';
      under.forEach((el) => el.style.removeProperty('background'));
    };
  }, [pageCut]);
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const clip = layers.find((c) => c.Id === (event.target as HTMLElement).dataset.layer);
    if (!clip) return;
    clock.stop();
    onSelect(clip.Id);
    drag.current = { clip, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    const dx = event.clientX - state.x,
      dy = event.clientY - state.y;
    if (!state.next && Math.hypot(dx, dy) < 2) return;
    state.next = {
      ...state.clip,
      X: clamp(state.clip.X + dx / (scale * project.Width)),
      Y: clamp(state.clip.Y + dy / (scale * project.Height)),
    };
    onClip(state.next, true);
  };
  const finish = (cancel: boolean) => {
    const state = drag.current;
    if (state?.next) onClip(cancel ? state.clip : state.next);
    drag.current = undefined;
  };

  return (
    <Box
      ref={frame}
      sx={{ height: 1, width: 1, display: 'grid', placeItems: 'center', overflow: 'hidden' }}
    >
      <div ref={slot} style={{ width: wide, height: high, background: '#000' }} />
      {createPortal(
        <div
          data-stage=""
          style={{
            position: 'fixed',
            left: spot.left,
            top: spot.top,
            width: wide,
            height: high,
            zIndex: raised ? 1201 : 1,
            overflow: 'hidden',
            userSelect: 'none',
          }}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={() => finish(false)}
          onPointerCancel={() => finish(true)}
        >
          <div style={{ position: 'absolute', inset: 0, background: '#000', clipPath: cut }} />
          {layers
            .filter((c) => c.Start <= time + 0.5 && endOf(c) > time - 0.1)
            .map((clip) => {
              const source = sources.get(clip.AssetId);
              const at = pose(clip, time);
              return (
                // Clip to the canvas first and move the result, as the renderer does.
                <div
                  key={clip.Id + '-' + source?.url}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    pointerEvents: 'none',
                    // Whatever lies under the video would hide it.
                    clipPath: tube && layers.indexOf(clip) < layers.indexOf(tube) ? cut : undefined,
                  }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      overflow: 'hidden',
                      pointerEvents: 'none',
                      transformOrigin: clip.X * 100 + '% ' + clip.Y * 100 + '%',
                      transform:
                        clip.Enter || clip.Exit || clip.Drift
                          ? 'translate(' +
                            at.x * 100 +
                            '%,' +
                            at.y * 100 +
                            '%) scale(' +
                            at.scale +
                            ')'
                          : undefined,
                    }}
                  >
                    <Layer
                      clip={clip}
                      clock={clock}
                      asset={source?.asset}
                      canvas={project}
                      url={source?.url ?? ''}
                      time={time}
                      playing={playing}
                      scale={scale}
                      notice={notice?.(clip.AssetId)}
                      onRelink={onRelink}
                      live={live && clip === tube}
                    />
                  </div>
                </div>
              );
            })}
          {layers.some(isTube) && (
            <RawVideo
              clock={clock}
              now={showing(heard)}
              next={showing(coming)}
              time={time}
              playing={playing}
              live={live}
              onLive={setLive}
            />
          )}
        </div>,
        document.body
      )}
    </Box>
  );
}

function EmptyStage({ onDiscover, onImport }: Pick<Props, 'onDiscover' | 'onImport'>) {
  return (
    <Stack
      direction="column"
      alignItems="center"
      justifyContent="center"
      sx={(theme) => ({
        height: 1,
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 1.5,
        border: '1px solid',
        borderColor: 'divider',
        backgroundImage:
          'radial-gradient(ellipse at 50% 10%, ' +
          tint(theme.vars.palette.primary.mainChannel, 0.07) +
          ', transparent 70%), radial-gradient(' +
          tint(theme.vars.palette.text.secondaryChannel, 0.12) +
          ' 0.8px, transparent 0.8px)',
        backgroundSize: '100% 100%, 16px 16px',
      })}
    >
      <Box
        sx={{
          position: 'relative',
          width: 102,
          height: 58,
          display: 'grid',
          placeItems: 'center',
          mb: 2,
        }}
      >
        {[-14, 14, 0].map((angle) => (
          <Box
            key={angle}
            sx={(theme) => ({
              position: 'absolute',
              width: 72,
              height: 48,
              border: '1px solid',
              borderRadius: 1.4,
              transform:
                'translate(' +
                angle * 1.2 +
                'px, ' +
                (angle ? 0 : 4) +
                'px) rotate(' +
                angle +
                'deg)',
              borderColor: tint(theme.vars.palette.primary.mainChannel, angle ? 0.35 : 0.75),
              bgcolor: 'background.paper',
              display: 'grid',
              placeItems: 'center',
              color: 'primary.main',
              backgroundImage:
                'linear-gradient(140deg, ' +
                tint(theme.vars.palette.primary.mainChannel, angle ? 0.07 : 0.22) +
                ', transparent)',
              boxShadow: angle ? 0 : 6,
            })}
          >
            {!angle && <Icon icon="material-symbols:play-arrow-rounded" width={32} />}
          </Box>
        ))}
      </Box>
      <Typography variant="h6" sx={{ fontSize: 18 }}>
        Start your edit
      </Typography>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ fontSize: 12.5, mt: 0.5, textAlign: 'center', px: 2 }}
      >
        Use an original file or mark a moment on YouTube.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <Button
          color="primary"
          variant="contained"
          size="small"
          onClick={onImport}
          startIcon={<Icon icon="material-symbols:add-rounded" width={17} />}
        >
          Import media
        </Button>
        <Button
          color="inherit"
          variant="outlined"
          size="small"
          onClick={onDiscover}
          startIcon={<Icon icon="material-symbols:youtube-video-rounded" width={18} />}
        >
          Find on YouTube
        </Button>
      </Stack>
    </Stack>
  );
}

function Timecode({
  clock,
  end,
  onSeek,
}: {
  clock: EditorClock;
  end: number;
  onSeek: Props['onSeek'];
}) {
  const time = usePosition(clock);
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{ fontSize: 11, color: 'text.secondary', fontFamily: mono }}
    >
      <Value
        inline
        time
        value={time}
        label="Playhead time"
        max={end}
        onCommit={onSeek}
        step={1 / FPS}
      />
      <Box component="span" sx={{ '@media (max-width:1120px)': { display: 'none' } }}>
        / {formatTime(end, 0)}
      </Box>
    </Stack>
  );
}

export function Preview(props: Props) {
  const { clock, project, onSeek, onToggle, mode, onMode, browser } = props;
  const [expanded, expand] = useState(false);
  const playing = usePlaying(clock);
  const end = projectEnd(project.Clips);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && expanded) {
        e.preventDefault();
        expand(false);
      }
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [expanded]);
  return (
    <Stack
      component="section"
      aria-label="Stage"
      sx={{
        '&&': { bgcolor: 'background.default' },
        ...(expanded && { position: 'fixed', inset: 0, zIndex: 1200 }),
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ height: 46, px: 2, flexShrink: 0 }}
      >
        <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
          {(['youtube', 'edit'] as const).map((item) => (
            <Button
              key={item}
              size="small"
              aria-pressed={mode === item}
              variant={mode === item ? 'soft' : 'text'}
              color={mode === item ? 'primary' : 'inherit'}
              onClick={() => onMode(item)}
              startIcon={
                <Icon
                  width={17}
                  icon={
                    item === 'youtube'
                      ? 'material-symbols:smart-display-rounded'
                      : 'material-symbols:movie-outline-rounded'
                  }
                />
              }
            >
              {item === 'youtube' ? 'YouTube' : 'Your edit'}
            </Button>
          ))}
        </Stack>
        {mode === 'youtube' ? (
          <BrowserTools />
        ) : (
          <Typography
            noWrap
            variant="caption"
            color="text.secondary"
            sx={{ pl: 1, fontVariantNumeric: 'tabular-nums' }}
          >
            {project.Width} × {project.Height} &nbsp; · &nbsp; {FPS} fps
          </Typography>
        )}
      </Stack>
      {mode === 'youtube' && browser}
      <Box sx={{ flex: 1, minHeight: 0, px: 2, display: mode === 'edit' ? 'block' : 'none' }}>
        {mode === 'edit' &&
          (end ? <Composition {...props} raised={expanded} /> : <EmptyStage {...props} />)}
      </Box>
      <Box
        sx={{
          height: 54,
          flexShrink: 0,
          display: mode === 'edit' ? 'grid' : 'none',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          whiteSpace: 'nowrap',
          px: 2,
        }}
      >
        <Timecode clock={clock} end={end} onSeek={onSeek} />
        <Stack direction="row" alignItems="center" spacing={0.25}>
          <Tool
            disabled={!end}
            label="Go to start · Home"
            icon="material-symbols:skip-previous-rounded"
            onClick={() => onSeek(0)}
            size={21}
          />
          <Tool
            disabled={!end}
            label="Previous frame · ←"
            icon="material-symbols:chevron-left-rounded"
            onClick={() => onSeek(clock.read() - 1 / FPS)}
            size={22}
          />
          <IconButton
            disabled={!end}
            size="small"
            aria-label={playing ? 'Pause' : 'Play'}
            title="Play or pause · Space"
            onClick={onToggle}
            sx={{
              width: 34,
              height: 34,
              color: 'primary.contrastText',
              bgcolor: 'primary.main',
              '&:hover': { bgcolor: 'primary.light' },
              '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.secondary' },
            }}
          >
            <Icon
              icon={
                playing ? 'material-symbols:pause-rounded' : 'material-symbols:play-arrow-rounded'
              }
              width={23}
            />
          </IconButton>
          <Tool
            disabled={!end}
            label="Next frame · →"
            icon="material-symbols:chevron-right-rounded"
            onClick={() => onSeek(clock.read() + 1 / FPS)}
            size={22}
          />
          <Tool
            disabled={!end}
            label="Go to end · End"
            icon="material-symbols:skip-next-rounded"
            onClick={() => onSeek(end)}
            size={21}
          />
        </Stack>
        <Box sx={{ justifySelf: 'end' }}>
          <Tool
            disabled={!end}
            label={expanded ? 'Exit expanded preview · Esc' : 'Expand preview'}
            icon={
              expanded
                ? 'material-symbols:fullscreen-exit-rounded'
                : 'material-symbols:fullscreen-rounded'
            }
            onClick={() => expand((v) => !v)}
            size={21}
          />
        </Box>
      </Box>
    </Stack>
  );
}
