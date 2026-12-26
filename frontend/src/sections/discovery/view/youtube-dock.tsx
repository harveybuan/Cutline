// The real YouTube site docked beside the editor. The page itself is a separate native view
// placed over the empty box below, with no access to the project, files or uploads.
import type { Draft } from '../marks';
import type { EditorClock } from '../../editor/editor-clock';

import { useRef, useState, useEffect } from 'react';

import { Box, Stack, Button, Typography } from '@mui/material';

import { Iconify } from 'src/components/iconify';

import { setMark } from '../marks';
import { usePlaying } from '../../editor/editor-clock';
import { call, errorText } from '../../studio/studio-api';
import { formatTime } from '../../editor/editor-timeline';
import { Tool, mono, Value, PanelBar } from '../../editor/editor-controls';

export type Marks = { id: string; from: number; to: number };
type Playback = {
  Id: string;
  Title: string;
  Time: number;
  Duration: number;
  Playing: boolean;
  Ad: boolean;
};
type Props = {
  clock: EditorClock;
  linked: (videoId: string) => boolean;
  onAdd: (marks: Marks) => void;
  close: () => void;
};
const read = () => call<Playback | null>('browser_state');
const act = (action: string) => call('browser_action', { action }).catch(() => {});
// Creating, moving and hiding the native view must happen in order, also across remounts.
let queue = Promise.resolve();

export function YouTubeDock({ clock, linked, onAdd, close }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [video, setVideo] = useState<Playback | null>(null);
  const [marks, setMarks] = useState<Draft>({ id: '' });
  const [error, fail] = useState('');
  const editing = usePlaying(clock);

  useEffect(() => {
    const el = box.current!;
    let shown = false;
    let active = true;
    let reading = false;
    let wasPlaying = false;
    const place = (visible: boolean) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const bounds = { x, y, width, height, viewport: window.innerHeight };
      queue = queue
        .then(() => call('place_browser', { bounds, visible }))
        .catch((e) => fail(errorText(e)));
    };
    // The native view covers every HTML layer, so step aside for dialogs and the big preview.
    const covered = () => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].some(
        (n) => !el.contains(document.elementFromPoint(x + width * n, y + height * n))
      );
    };
    const tick = async () => {
      const visible = !covered();
      if (visible !== shown) {
        shown = visible;
        if (!visible) act('pause');
        place(visible);
      }
      if (reading) return;
      reading = true;
      try {
        const next = await read();
        if (!active) return;
        // Starting a video stops the edit. The effect below handles the reverse.
        if (next?.Playing && !wasPlaying) clock.stop();
        wasPlaying = !!next?.Playing;
        setVideo(next);
      } catch {
        // The page can be between two addresses. The next tick reads it again.
      } finally {
        reading = false;
      }
    };
    tick();
    const timer = setInterval(tick, 200);
    const observer = new ResizeObserver(() => {
      if (shown) place(true);
    });
    observer.observe(el);
    return () => {
      active = false;
      clearInterval(timer);
      observer.disconnect();
      act('pause');
      place(false);
    };
  }, [clock]);
  useEffect(() => {
    if (editing) act('pause');
  }, [editing]);

  const { from, to }: Draft = video && marks.id === video.Id ? marks : { id: '' };
  const ready = !!video && !video.Ad && video.Duration > 0;
  // Ask the player at the moment of the click. The displayed time trails it, and macOS
  // slows the polling above to a crawl whenever the window is covered.
  const markNow = async (side: 'from' | 'to') => {
    try {
      const at = await read();
      if (!at || at.Ad || !at.Duration) return;
      setVideo(at);
      setMarks((old) => setMark(old, at.Id, side, at.Time));
    } catch (e) {
      fail(errorText(e));
    }
  };
  const retime = (side: 'from' | 'to') => (n: number) =>
    setMarks((old) => setMark(old, old.id, side, n));
  const complete = from !== undefined && to !== undefined;

  return (
    <Stack component="section" aria-label="YouTube">
      <PanelBar icon="material-symbols:smart-display-rounded" title="YouTube">
        <Stack direction="row">
          <Tool
            label="Back"
            icon="material-symbols:arrow-back-rounded"
            onClick={() => act('back')}
          />
          <Tool
            label="Forward"
            icon="material-symbols:arrow-forward-rounded"
            onClick={() => act('forward')}
          />
          <Tool
            label="YouTube home"
            icon="material-symbols:home-outline-rounded"
            onClick={() => act('home')}
          />
          <Tool label="Show media" icon="material-symbols:close-rounded" onClick={close} />
        </Stack>
      </PanelBar>
      <Box
        ref={box}
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'common.black',
        }}
      >
        <Typography variant="caption" color="text.secondary">
          {error}
        </Typography>
      </Box>
      <Stack spacing={1} sx={{ px: 1.5, py: 1.25, flexShrink: 0 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography noWrap sx={{ flex: 1, fontSize: 12.5, fontWeight: 600 }}>
            {video?.Title || 'Open a video to mark a clip'}
          </Typography>
          {video && (
            <Typography sx={{ fontFamily: mono, fontSize: 11.5, color: 'text.secondary' }}>
              {video.Ad
                ? 'Ad playing'
                : formatTime(video.Time) + ' / ' + formatTime(video.Duration, 0)}
            </Typography>
          )}
        </Stack>
        <Stack direction="row" alignItems="center" spacing={0.75}>
          <Button
            size="small"
            variant="outlined"
            color="inherit"
            disabled={!ready}
            onClick={() => markNow('from')}
          >
            Mark in
          </Button>
          <Box sx={{ width: 88 }}>
            <Value
              time
              label="Clip in"
              value={from ?? 0}
              max={video?.Duration}
              disabled={!ready || from === undefined}
              onCommit={retime('from')}
            />
          </Box>
          <Button
            size="small"
            variant="outlined"
            color="inherit"
            disabled={!ready}
            onClick={() => markNow('to')}
          >
            Mark out
          </Button>
          <Box sx={{ width: 88 }}>
            <Value
              time
              label="Clip out"
              value={to ?? 0}
              max={video?.Duration}
              disabled={!ready || to === undefined}
              onCommit={retime('to')}
            />
          </Box>
          <Box flex={1} />
          <Button
            size="small"
            variant="contained"
            color="primary"
            disabled={!complete}
            title={linked(marks.id) ? 'Uses the original you linked' : 'Asks for the original once'}
            startIcon={<Iconify icon="material-symbols:add-rounded" width={17} />}
            onClick={() => complete && onAdd({ id: marks.id, from, to })}
          >
            Add clip
          </Button>
        </Stack>
      </Stack>
    </Stack>
  );
}
