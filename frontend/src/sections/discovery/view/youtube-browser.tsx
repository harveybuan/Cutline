// The real YouTube or Twitch site on the stage. Mark a start and an end while a YouTube video
// plays and the clip goes straight to the timeline. A live stream can be recorded instead.
import type { EditorClock } from '../../editor/editor-clock';

import { useRef, useState, useEffect } from 'react';

import { Box, Stack, Button, Typography } from '@mui/material';

import { Icon } from 'src/ui/icon';

import { useNativeView } from '../native-view';
import { read as readLive, start as record, useLive, running, chooseSite } from '../../live/live';
import { LiveMark, LivePanel, RecordButton } from '../../live/live-bar';
import { Tool, mono } from '../../editor/editor-controls';
import { call, errorText } from '../../studio/studio-api';
import { formatTime } from '../../editor/editor-timeline';

export type Playback = {
  Site: 'youtube' | 'twitch';
  Id: string;
  Title: string;
  Time: number;
  Duration: number;
  Playing: boolean;
  Ad: boolean;
  /** It is on the air now, and not a recording of a stream. */
  Live: boolean;
};
/** Twitch's search does not answer inside Cutline. These are the pages that can be opened instead. */
type Search = { Term: string; Channel: string | null; Category: string | null };
type Props = {
  clock: EditorClock;
  paused: boolean;
  onAdd: (video: Playback, from: number, to: number) => void;
};
const read = () => call<Playback | null>('browser_state');
const act = (action: string) => call('browser_action', { action }).catch(() => {});

export function BrowserTools() {
  const { site } = useLive();
  return (
    <Stack direction="row" alignItems="center">
      {(['youtube', 'twitch'] as const).map((name) => (
        <Button
          key={name}
          size="small"
          color="inherit"
          aria-pressed={site === name}
          onClick={() => chooseSite(name)}
          sx={{
            minWidth: 0,
            px: 0.75,
            fontSize: 12,
            color: site === name ? 'primary.main' : 'text.secondary',
          }}
        >
          {name === 'twitch' ? 'Twitch' : 'YouTube'}
        </Button>
      ))}
      <Tool label="Back" icon="material-symbols:arrow-back-rounded" onClick={() => act('back')} />
      <Tool
        label="Forward"
        icon="material-symbols:arrow-forward-rounded"
        onClick={() => act('forward')}
      />
      <Tool
        label="Home page"
        icon="material-symbols:home-outline-rounded"
        onClick={() => act('home')}
      />
    </Stack>
  );
}

export function YouTubeBrowser({ clock, paused, onAdd }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [video, setVideo] = useState<Playback | null>(null);
  const [start, setStart] = useState<{ id: string; at: number }>();
  const [error, fail] = useState('');
  const [search, setSearch] = useState<Search | null>(null);
  const { site, record: always } = useLive();
  useNativeView(box, site, fail);

  useEffect(() => {
    let active = true;
    let reading = false;
    const timer = setInterval(async () => {
      if (reading) return;
      reading = true;
      try {
        const next = await read();
        const asked = site === 'twitch' ? await call<Search | null>('twitch_search') : null;
        if (!active) return;
        if (next?.Playing) clock.stop();
        setVideo(next);
        setSearch(asked);
      } catch {
        // The page can be between two addresses. The next reading tries again.
      } finally {
        reading = false;
      }
    }, 200);
    return () => {
      active = false;
      clearInterval(timer);
      setVideo(null);
      setSearch(null);
      act('pause');
    };
  }, [clock, site]);
  // Each stream is recorded by itself only once, so one that was stopped stays stopped.
  const taken = useRef('');
  const onAir = video?.Live && !video.Ad ? video.Site + video.Id : '';
  useEffect(() => {
    if (!always || !onAir || taken.current === onAir || running(readLive().recording)) return;
    taken.current = onAir;
    void record();
  }, [always, onAir]);
  useEffect(() => {
    if (paused) act('pause');
  }, [paused]);

  // Ask the player at the moment of the click. The displayed time trails it.
  const now = async (apply: (at: Playback) => void) => {
    try {
      const at = await read();
      if (at && !at.Ad && at.Duration) apply(at);
    } catch (e) {
      fail(errorText(e));
    }
  };
  const begin = () => now((at) => setStart({ id: at.Id, at: at.Time }));
  const finish = () =>
    now((at) => {
      if (start?.id === at.Id && Math.abs(at.Time - start.at) >= 0.1) onAdd(at, start.at, at.Time);
      setStart(undefined);
    });
  const open = (to: 'channel' | 'category') =>
    call('twitch_open', { to }).catch((e) => fail(errorText(e)));
  const live = !!video?.Live;
  // Only a YouTube video can be put on the timeline without a file.
  const ready = !!video && video.Site === 'youtube' && !live && !video.Ad && video.Duration > 0;
  const clipping = ready && start?.id === video.Id;

  return (
    <>
      <Box
        ref={box}
        sx={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', bgcolor: '#000' }}
      >
        <Typography variant="caption" color="text.secondary">
          {error}
        </Typography>
      </Box>
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ height: 54, px: 2, flexShrink: 0 }}
      >
        <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600 }}>
          {search
            ? "Twitch's search does not work inside Cutline"
            : video?.Title ||
              (site === 'twitch'
                ? 'Open a channel that is live, then record it here'
                : 'Search or open a video, then clip it here')}
        </Typography>
        {search?.Channel && (
          <Button size="small" color="inherit" onClick={() => void open('channel')}>
            Open channel {search.Channel}
          </Button>
        )}
        {search?.Category && (
          <Button size="small" color="inherit" onClick={() => void open('category')}>
            Open category {search.Term}
          </Button>
        )}
        {live && <LiveMark />}
        {video && !live && (
          <Typography
            noWrap
            sx={{
              fontFamily: mono,
              fontSize: 11.5,
              color: clipping ? 'primary.main' : 'text.secondary',
            }}
          >
            {video.Ad
              ? 'Ad playing'
              : clipping
                ? 'Clip ' + formatTime(Math.abs(video.Time - start.at), 1)
                : formatTime(video.Time, 0) + ' / ' + formatTime(video.Duration, 0)}
          </Typography>
        )}
        {live && <RecordButton />}
        {!live && site === 'youtube' && (
          <>
            {clipping ? (
              <Button size="small" color="inherit" onClick={() => setStart(undefined)}>
                Cancel
              </Button>
            ) : (
              <Button
                size="small"
                color="inherit"
                disabled={!ready}
                onClick={() => now((at) => onAdd(at, 0, at.Duration))}
              >
                Add whole video
              </Button>
            )}
            <Button
              size="small"
              variant="contained"
              color="primary"
              disabled={!ready}
              onClick={clipping ? finish : begin}
              startIcon={
                <Icon
                  icon={
                    clipping
                      ? 'material-symbols:add-rounded'
                      : 'material-symbols:content-cut-rounded'
                  }
                  width={17}
                />
              }
            >
              {clipping ? 'End clip' : 'Start clip'}
            </Button>
          </>
        )}
      </Stack>
      <LivePanel />
    </>
  );
}
