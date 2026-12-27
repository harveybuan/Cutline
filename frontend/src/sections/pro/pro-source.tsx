// The file opened from the bin: play it, mark a part and put it in the edit.
import type { KeyboardEvent } from 'react';
import type { BinItem } from './engine-types';
import type { View } from './pro-viewer-range';
import type { Kind, Stream } from './pro-viewer-transport-math';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { Icon } from 'src/ui/icon';

import { usePlayer } from './pro-viewer-player';
import { TimeRuler } from './pro-viewer-ruler';
import { TICKS, seconds } from './engine-types';
import { SoundGraph } from './pro-viewer-graph';
import { call } from '../studio/studio-api';
import { useViewer, setViewer } from './pro-viewer';
import { useQuery, perform } from './pro-fields';
import { Pick } from './pro-params';
import { formatTime } from '../editor/editor-timeline';
import { frameTicks, marksInput } from './pro-viewer-range';
import { Tool, mono, PanelBar } from '../editor/editor-controls';
import { NOTHING, setSource, playPrefs } from './pro-viewer-transport';
import { ZOOMS, loopSpan, shuttled, wheelZoom } from './pro-viewer-math';
import { playRange, placeInput, stepFrames, frameFormat } from './pro-viewer-transport-math';
import { run, read, pause, notify, pickSave, pictureOf, useEngine, readPlayhead } from './engine';

type Source = {
  item: number;
  playhead: number;
  start: number;
  end: number;
  fps: number;
  markIn: number | null;
  markOut: number | null;
  subclip?: unknown;
};
type Media = { item: number; path: string };

const findItem = (items: BinItem[], id: number): BinItem | undefined => {
  for (const item of items) {
    if (item.item === id) return item;
    const inside = item.children && findItem(item.children, id);
    if (inside) return inside;
  }
  return undefined;
};

/** An address the player can open, when the app can give one for this file. */
function useAddress(item?: number) {
  const found = useQuery<Media[] | Media>('media.status', item === undefined ? {} : { item });
  const path = [found ?? []].flat().find((m) => m.item === item)?.path;
  const [address, setAddress] = useState<{ path: string; url?: string }>();
  useEffect(() => {
    if (!path) return undefined;
    let open = true;
    call<string>('engine_media', { path })
      .then((url) => open && setAddress({ path, url }))
      .catch(() => open && setAddress({ path }));
    return () => {
      open = false;
    };
  }, [path]);
  return address && address.path === path ? address.url : undefined;
}

export function SourceMonitor() {
  const { project, playing, state } = useEngine();
  const { sourceZoom: zoom } = useViewer();
  const [moved, setMoved] = useState(0);
  const source = useQuery<Source>('source.inspect', {}, moved);
  const [drag, setDrag] = useState<number>();
  const [picture, setPicture] = useState<string>();
  const [broken, setBroken] = useState<string>();
  const [loop, setLoop] = useState(false);
  const [view, setView] = useState<View>([0, 1]);
  const [streams, setStreams] = useState<string[]>(['picture', 'sound']);
  /** The picture's own pixels, for magnification. */
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const area = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const wanted = useRef<number>(undefined);
  const moving = useRef<Promise<void>>(undefined);
  const item = source?.item ?? undefined;
  const ready = item !== undefined;
  const address = useAddress(item);
  // A file the player cannot read is shown as pictures, as before.
  const url = address === broken ? undefined : address;
  const from = seconds(source?.start ?? 0);
  const to = seconds(source?.end ?? 0);
  const fps = source?.fps || 30;
  const mark = (at: number | null | undefined) => (typeof at === 'number' ? seconds(at) : null);
  const [markIn, markOut] = [mark(source?.markIn), mark(source?.markOut)];
  const span = loopSpan(from, to, markIn, markOut, fps);
  const entry = ready ? findItem(project?.root.children ?? [], item) : undefined;
  const audio = entry?.type === 'Audio';

  /** Tell the engine where the playhead is. Only the newest place is sent. */
  const tell = (next: number) => {
    wanted.current = next;
    moving.current ??= (async () => {
      while (wanted.current !== undefined) {
        const at: number = wanted.current;
        wanted.current = undefined;
        await run('source.setPlayhead', { seconds: at });
      }
      moving.current = undefined;
      setMoved((n) => n + 1);
    })();
    return moving.current;
  };
  const player = usePlayer(video, { span: loop ? span : [from, to], loop, onStop: tell });
  const { speed, stop, show } = player;
  const held = seconds(source?.playhead ?? 0);
  const time = drag ?? (url ? player.time : held);

  // The player follows when something else moves the source playhead.
  useEffect(() => {
    if (!speed && drag === undefined) show(held);
    // Only for a new place or a new file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, url]);
  // Only one of the two monitors makes sound.
  useEffect(() => {
    if (playing) stop();
  }, [playing, stop]);
  useEffect(() => {
    stop(false);
    setDrag(undefined);
    setView([0, 1]);
    setNatural({ width: 0, height: 0 });
  }, [item, stop]);
  useEffect(() => {
    if (item === undefined || url) {
      setPicture(undefined);
      return undefined;
    }
    let open = true;
    pictureOf(item, time, 960)
      .then((next) => open && setPicture(next.url))
      .catch(() => open && setPicture(undefined));
    return () => {
      open = false;
    };
  }, [item, time, url, project]);

  /** Shown pixels to each pixel of the file, when the whole picture is fitted. */
  const fitted = () => {
    const box = area.current;
    if (!box || !natural.width) return 1;
    return Math.min(box.clientWidth / natural.width, box.clientHeight / natural.height);
  };
  const latest = useRef({ zoom, fitted });
  latest.current = { zoom, fitted };
  useEffect(() => {
    const el = area.current;
    // React's wheel events cannot stop the page from zooming, so this one is added by hand.
    const wheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      e.preventDefault();
      const now = latest.current;
      const fit = now.fitted();
      setViewer({ sourceZoom: wheelZoom(now.zoom === 'fit' ? fit : now.zoom, e.deltaY, fit) });
    };
    el?.addEventListener('wheel', wheel, { passive: false });
    return () => el?.removeEventListener('wheel', wheel);
  }, []);

  const seekSource = (next: number) => {
    stop();
    setDrag(next);
    show(next);
    void tell(next);
  };
  /** The control is free again once the engine has the last place. */
  const release = () => void (moving.current ?? Promise.resolve()).then(() => setDrag(undefined));
  const now = () => (video.current && url ? video.current.currentTime : time);
  const start = (next: number, once?: Parameters<typeof player.play>[1]) => {
    void pause();
    player.play(next, once);
  };
  const toggle = () => (speed ? stop() : start(1));
  const marking = async (command: string) => {
    if (!ready) return;
    const at = now();
    stop();
    await tell(at);
    await perform(command, { target: 'source' });
    setDrag(undefined);
    setMoved((n) => n + 1);
  };
  const playPart = async (kind: Kind) => {
    const prefs = await playPrefs();
    const at = { playhead: now(), markIn, markOut, start: from, end: to, fps };
    const part = url ? playRange(kind, at, prefs) : undefined;
    if (!part) return notify(NOTHING, true);
    stop();
    return start(1, {
      span: [part.from, part.to],
      rest: part.rest,
      loop: loop && kind === 'inToOut',
      here: kind === 'toOut',
    });
  };
  const step = async (frames: -1 | 1, many: boolean) => {
    if (!ready) return;
    const count = many ? (await playPrefs()).step : 1;
    seekSource(stepFrames(now(), frames * count, fps, from, to));
    release();
  };

  const frame = frameTicks(fps, TICKS);
  const bounds = { start: source?.start ?? 0, end: source?.end ?? 0 };
  const range = {
    start: source?.markIn ?? bounds.start,
    end:
      typeof source?.markOut === 'number'
        ? Math.min(bounds.end, source.markOut + frame)
        : bounds.end,
  };

  const place = async (insert: boolean, stream: Stream) => {
    if (!source || item === undefined) return;
    if (stream === 'both') {
      await perform(insert ? 'source.insert' : 'source.overwrite');
      return;
    }
    // As insert and overwrite do: the edit's in mark comes before its playhead.
    const at = read().sequence?.in ?? Math.round(readPlayhead() * TICKS);
    const input = placeInput({ ...source, item }, frame, at, insert, stream);
    if (!input) {
      notify('The marked part is empty.', true);
      return;
    }
    if ((await perform('timeline.place', input)) !== undefined)
      await perform('playhead.set', { time: at + input.duration });
  };
  const taken: Stream =
    streams.length === 2 ? 'both' : streams[0] === 'sound' ? 'sound' : 'picture';

  const exportFrame = async () => {
    if (item === undefined || audio) {
      notify('There is no picture to export.', true);
      return;
    }
    const at = now();
    stop();
    const name = (entry?.name ?? 'Frame').replace(/\.\w+$/, '');
    const path = await pickSave(name + '.png', ['png', 'jpg', 'tiff', 'bmp']).catch(
      () => undefined
    );
    if (!path) return;
    const format = frameFormat(path);
    if (!format) {
      notify('End the name with .png, .jpg, .tiff or .bmp.', true);
      return;
    }
    await tell(at);
    const done = await perform('file.exportFrame', {
      target: 'source',
      item,
      path,
      format,
      time: Math.round(at * TICKS),
    });
    if (done !== undefined) notify('Frame saved');
  };

  // The menus and shortcuts reach this monitor while it is on show.
  useEffect(() =>
    setSource({
      play: playPart,
      loop: () => setLoop((v) => !v),
      shuttle: (next) => (url ? start(next) : notify(NOTHING, true)),
      step,
      mark: marking,
      place,
      exportFrame,
    })
  );

  // The script panel plays takes here and reads the moment from the player.
  const asked = useRef({ item, start, stop, seekSource });
  asked.current = { item, start, stop, seekSource };
  useEffect(() => {
    const begin = (event: Event) => {
      const wish = (event as CustomEvent<{ item: number; from: number }>).detail;
      const monitor = asked.current;
      if (wish.item !== monitor.item) return;
      monitor.seekSource(wish.from);
      monitor.start(1);
    };
    const end = () => asked.current.stop();
    window.addEventListener('cutline-source-play', begin);
    window.addEventListener('cutline-source-stop', end);
    return () => {
      window.removeEventListener('cutline-source-play', begin);
      window.removeEventListener('cutline-source-stop', end);
    };
  }, []);
  /** Drag the marked part to a track, with the streams the button names. */
  const lift = (stream: Stream) => (event: React.DragEvent) => {
    const input = source && ready ? placeInput({ ...source, item }, frame, 0, false, stream) : null;
    if (!input) {
      event.preventDefault();
      return;
    }
    stop();
    const { sourceIn, duration, video: picture, audio: sound } = input;
    event.dataTransfer.setData(
      'application/x-cutline-item',
      JSON.stringify({
        item,
        name: entry?.name,
        seconds: seconds(duration),
        part: { sourceIn, duration, video: picture, audio: sound },
      })
    );
  };

  const keys = (e: KeyboardEvent) => {
    // Keys from a list that opened out of the panel are the list's own.
    const inside = e.currentTarget.contains(e.target as Node);
    if (!ready || !inside || e.defaultPrevented || e.ctrlKey || e.altKey) return;
    const onButton = (e.target as HTMLElement).closest('button');
    const key = e.key.toLowerCase();
    let action: (() => unknown) | undefined;
    if (e.metaKey) {
      const clears: Record<string, string> = {
        i: 'markers.clearIn',
        o: 'markers.clearOut',
        x: 'markers.clearInOut',
      };
      if (e.shiftKey && clears[key]) action = () => marking(clears[key]);
    } else if (key === 'arrowleft' || key === 'arrowright') {
      action = () => step(key === 'arrowleft' ? -1 : 1, e.shiftKey);
    } else if (e.shiftKey) {
      if (key === 'i') action = () => marking('markers.goToIn');
      if (key === 'o') action = () => marking('markers.goToOut');
    } else {
      const plain: Record<string, (() => unknown) | undefined> = {
        ' ': url && !onButton ? toggle : undefined,
        j: url ? () => start(shuttled(speed, -1)) : undefined,
        k: url ? stop : undefined,
        l: url ? () => start(shuttled(speed, 1)) : undefined,
        i: () => marking('markers.markIn'),
        o: () => marking('markers.markOut'),
      };
      action = plain[key];
    }
    if (!action) return;
    // The edit's own keys must not act as well.
    e.preventDefault();
    e.stopPropagation();
    void action();
  };

  const length = Math.max(to - from, 0.001);
  const graph = ready && (
    <SoundGraph
      item={item}
      from={from + view[0] * length}
      to={from + view[1] * length}
      time={time}
      marked={span}
      large={audio}
      onSeek={(next) => {
        seekSource(next);
        release();
      }}
    />
  );
  const sized =
    zoom === 'fit' || !natural.width
      ? { width: 1, height: 1, objectFit: 'contain' as const }
      : {
          width: `${natural.width * zoom}px`,
          height: `${natural.height * zoom}px`,
          m: 'auto',
          flexShrink: 0,
        };
  // The wheel reaches magnifications between the listed ones.
  const zooms = [...ZOOMS, ...(typeof zoom === 'number' && !ZOOMS.includes(zoom) ? [zoom] : [])];
  return (
    <Stack
      component="section"
      aria-label="Source monitor"
      data-monitor="source"
      tabIndex={0}
      onKeyDown={keys}
      onPointerDown={(e) => {
        // A click on the picture or the graph takes the keys.
        const target = e.target as HTMLElement;
        if (!e.currentTarget.contains(target)) return;
        if (!target.closest('button,input,[role=slider],[role=combobox]'))
          (e.currentTarget as HTMLElement).focus();
      }}
      sx={{ height: 1, minHeight: 0, '&:focus-visible': { outline: '1px solid #4c9dff' } }}
    >
      <PanelBar icon="material-symbols:movie-outline-rounded" title="Source">
        <Box sx={{ width: 90 }}>
          <Pick
            label="Magnification"
            value={String(zoom)}
            options={[
              ['fit', 'Fit'],
              ...zooms.map((z): [string, string] => [String(z), Math.round(z * 100) + '%']),
            ]}
            onPick={(next) => setViewer({ sourceZoom: next === 'fit' ? 'fit' : Number(next) })}
          />
        </Box>
      </PanelBar>
      <Box
        ref={area}
        sx={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          display: 'flex',
          alignItems: zoom === 'fit' ? 'center' : 'flex-start',
          justifyContent: zoom === 'fit' ? 'center' : 'flex-start',
          overflow: zoom === 'fit' || audio ? 'hidden' : 'auto',
          bgcolor: 'black',
        }}
      >
        {url && (
          <Box
            component="video"
            ref={video}
            src={url}
            preload="auto"
            aria-label="Source video"
            data-monitor="source-video"
            onError={() => setBroken(url)}
            onLoadedMetadata={(e: React.SyntheticEvent<HTMLVideoElement>) => {
              const el = e.currentTarget;
              setNatural({ width: el.videoWidth, height: el.videoHeight });
              show(held);
            }}
            sx={{ ...sized, display: audio ? 'none' : 'block' }}
          />
        )}
        {audio && <Box sx={{ width: 1, height: 1, minHeight: 0, px: 2, py: 1 }}>{graph}</Box>}
        {!url && !audio && ready && picture && (
          <Box
            component="img"
            src={picture}
            alt="Source picture"
            onLoad={(e: React.SyntheticEvent<HTMLImageElement>) => {
              const el = e.currentTarget;
              setNatural({ width: el.naturalWidth, height: el.naturalHeight });
            }}
            sx={sized}
          />
        )}
        {!url && !audio && !(ready && picture) && (
          <Typography variant="caption" color="grey.500" sx={{ m: 'auto' }}>
            {ready ? 'No picture' : 'Double-click a file in the project to look at it here'}
          </Typography>
        )}
      </Box>
      {ready && (
        <TimeRuler
          label="Source"
          from={from}
          to={to}
          time={time}
          fps={fps}
          playing={speed !== 0}
          view={view}
          onView={setView}
          onSeek={seekSource}
          onRelease={release}
          marks={{
            range,
            bounds,
            frame,
            set: { in: markIn !== null, out: markOut !== null },
            stamp: `${item}:${state?.revision}`,
            // A subclip's range is fixed.
            onCommit: source?.subclip
              ? undefined
              : async (next, edge) => {
                  const done = await perform(
                    'project.setMarks',
                    marksInput(item, next, edge, frame)
                  );
                  setMoved((n) => n + 1);
                  return done;
                },
          }}
        />
      )}
      <Box sx={{ px: 2 }}>{!audio && graph}</Box>
      <Stack
        direction="row"
        flexWrap="wrap"
        alignItems="center"
        gap={0.5}
        sx={{ pl: 1.25, pr: 2, pt: 0.5 }}
      >
        <Tool
          label="Go to the in mark · ⇧I"
          icon="material-symbols:skip-previous-rounded"
          disabled={!ready}
          onClick={() => void marking('markers.goToIn')}
        />
        <Tool
          label="Previous source frame · ←"
          icon="material-symbols:chevron-left-rounded"
          disabled={!ready}
          onClick={() => void step(-1, false)}
        />
        <Tool
          label={speed ? 'Pause the source' : 'Play the source · Space'}
          icon={speed ? 'material-symbols:pause-rounded' : 'material-symbols:play-arrow-rounded'}
          disabled={!url}
          onClick={toggle}
        />
        <Tool
          label="Next source frame · →"
          icon="material-symbols:chevron-right-rounded"
          disabled={!ready}
          onClick={() => void step(1, false)}
        />
        <Tool
          label="Go to the out mark · ⇧O"
          icon="material-symbols:skip-next-rounded"
          disabled={!ready}
          onClick={() => void marking('markers.goToOut')}
        />
        <Tool
          label="Play in to out"
          icon="material-symbols:play-circle-outline-rounded"
          disabled={!url}
          onClick={() => void playPart('inToOut')}
        />
        <Tool
          label={loop ? 'Stop looping' : 'Loop between the marks'}
          icon="material-symbols:repeat-rounded"
          active={loop}
          disabled={!url}
          onClick={() => setLoop((v) => !v)}
        />
        <Tool
          label="Clear both marks · ⇧⌘X"
          icon="material-symbols:backspace-outline-rounded"
          disabled={markIn === null && markOut === null}
          onClick={() => void marking('markers.clearInOut')}
        />
        <Tool
          label="Export this frame…"
          icon="material-symbols:upload-file-outline-rounded"
          disabled={!ready || audio}
          onClick={() => void exportFrame()}
        />
        <Typography sx={{ fontFamily: mono, fontSize: 12, flex: 1 }}>
          {formatTime(time)}
          {Math.abs(speed) > 1 || speed < 0 || (speed > 0 && speed < 1) ? `  ${speed}×` : ''}
          {markIn !== null && `  In ${formatTime(markIn)}`}
          {markOut !== null && `  Out ${formatTime(markOut)}`}
        </Typography>
      </Stack>
      <Stack
        direction="row"
        flexWrap="wrap"
        alignItems="center"
        gap={1}
        sx={{ pl: 1.5, pr: 2, pb: 1.5 }}
      >
        <Button size="small" disabled={!ready} onClick={() => void marking('markers.markIn')}>
          Mark in
        </Button>
        <Button size="small" disabled={!ready} onClick={() => void marking('markers.markOut')}>
          Mark out
        </Button>
        <Box sx={{ flex: 1 }} />
        {(
          [
            ['picture', 'Picture', 'material-symbols:movie-outline-rounded', audio],
            ['sound', 'Sound', 'material-symbols:music-note-rounded', false],
            ['both', 'Picture and sound', 'material-symbols:drag-indicator', audio],
          ] as const
        ).map(([stream, name, icon, off]) => (
          <Box
            key={stream}
            draggable={ready && !off}
            title={`Drag to the timeline: ${name.toLowerCase()}`}
            onDragStart={lift(stream)}
            sx={{
              display: 'grid',
              cursor: 'grab',
              opacity: ready && !off ? 1 : 0.35,
              color: 'text.secondary',
            }}
          >
            <Icon icon={icon} width={18} />
          </Box>
        ))}
        <ToggleButtonGroup
          size="small"
          aria-label="What insert and overwrite take"
          value={streams}
          onChange={(_, next: string[]) => next.length && setStreams(next)}
          sx={{
            p: '2px',
            '& .MuiToggleButton-root': { py: 0, px: 1, fontSize: 12, borderRadius: 0.75 },
          }}
        >
          <ToggleButton value="picture" sx={{ textTransform: 'none' }}>
            Picture
          </ToggleButton>
          <ToggleButton value="sound" sx={{ textTransform: 'none' }}>
            Sound
          </ToggleButton>
        </ToggleButtonGroup>
        <Button
          size="small"
          variant="outlined"
          disabled={!ready}
          onClick={() => void place(true, taken)}
        >
          Insert
        </Button>
        <Button
          size="small"
          variant="outlined"
          disabled={!ready}
          onClick={() => void place(false, taken)}
        >
          Overwrite
        </Button>
      </Stack>
    </Stack>
  );
}
