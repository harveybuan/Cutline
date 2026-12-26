// Plays a YouTube clip as plain moving video, in a native view behind the page. The stage opens a
// clear area over it once it shows the right moment. Until then the cover picture stays.
import type { Clip, Asset } from '../../studio/types';
import type { Box as Area } from '../../editor/editor-hole';
import type { EditorClock } from '../../editor/editor-clock';

import { useRef, useState, useEffect, useCallback } from 'react';

import { Stack, Button, Typography } from '@mui/material';

import { call } from '../../studio/studio-api';
import { alpha, clamp } from '../../editor/editor-timeline';

type Cue = { id: string; time: number; play: boolean; volume: number };
type State = {
  Id: string;
  Cued: boolean;
  Time: number;
  Playing: boolean;
  Ready: boolean;
  Ad: boolean;
  Skip: boolean;
};
type Props = {
  clock: EditorClock;
  clip?: Clip;
  asset?: Asset;
  /** The whole picture, in page pixels. */
  area?: Area;
  time: number;
  playing: boolean;
  live: boolean;
  onLive: (live: boolean) => void;
};
let queue = Promise.resolve();

export function RawVideo({ clock, clip, asset, area, time, playing, live, onLive }: Props) {
  const [ad, setAd] = useState<{ skip: boolean }>();
  const [slow, setSlow] = useState(false);
  const id = asset?.YouTube ?? '';
  const spot = area && [area.left, area.top, area.width, area.height].map(Math.round).join();

  useEffect(() => {
    if (!spot) return;
    const [x, y, width, height] = spot.split(',').map(Number);
    const bounds = { x, y, width, height, viewport: window.innerHeight };
    queue = queue.then(() => call('place_player', { bounds, visible: true })).catch(() => {});
  }, [spot]);

  const want = useRef<(Cue & { base: number }) | undefined>(undefined);
  const base = clip ? clip.Start - clip.Offset + (asset?.Shift ?? 0) : 0;
  const target = clip ? clamp(time, clip.Start, clip.Start + clip.Duration) - base : 0;
  want.current = clip && {
    id,
    base,
    time: target,
    play: playing,
    volume: clip.Volume * alpha(clip, time),
  };

  // Dragging the playhead asks for many frames. Send one at a time and always the latest.
  const sending = useRef(false);
  const again = useRef(false);
  const last = useRef<Cue | undefined>(undefined);
  const sent = useRef(0);
  const send = useCallback(async () => {
    if (sending.current) {
      again.current = true;
      return;
    }
    sending.current = true;
    do {
      again.current = false;
      const w = want.current;
      // While playing, the clock is ahead of what was last drawn.
      const cue: Cue | undefined = w
        ? {
            id: w.id,
            time: w.play ? clock.read() - w.base : w.time,
            play: w.play,
            volume: w.volume,
          }
        : last.current && { ...last.current, play: false };
      if (cue) {
        last.current = cue;
        sent.current = Date.now();
        await queue;
        await call('cue_player', cue).catch(() => {});
      }
    } while (again.current);
    sending.current = false;
  }, [clock]);

  // While playing, the video runs by itself and only cuts need a new cue.
  const frame = playing ? 0 : target;
  useEffect(() => {
    send();
  }, [send, id, clip?.Id, playing, frame]);
  useEffect(
    () => () => {
      want.current = undefined;
      send();
      const bounds = { x: 0, y: 0, width: 40, height: 24, viewport: window.innerHeight };
      queue = queue.then(() => call('place_player', { bounds, visible: false })).catch(() => {});
    },
    [send]
  );

  const active = !!clip;
  useEffect(() => {
    if (!active) {
      onLive(false);
      return undefined;
    }
    let open = true;
    let reading = false;
    let waits = 0;
    if (playing) clock.hold(true);
    const timer = setInterval(async () => {
      if (reading) return;
      reading = true;
      try {
        const now = await call<State>('player_state');
        const w = want.current;
        if (!open || !w) return;
        const here = now.Id === w.id;
        waits = here && now.Ready ? 0 : waits + 1;
        setAd(here && now.Ad ? { skip: now.Skip } : undefined);
        setSlow(waits > 100 && !now.Ad);
        if (!here || !now.Cued) {
          // A new address takes a moment to answer. Asking again too soon would restart it.
          if (here || waits % 40 === 1) send();
          onLive(false);
          return;
        }
        if (now.Ready) onLive(true);
        else if (now.Ad || waits > 10) onLive(false);
        if (!w.play) return;
        clock.hold(!now.Playing);
        if (!now.Playing) {
          if (waits % 10 === 9) send();
          return;
        }
        // A jump takes a moment to show. Until then the video still reports the old place.
        if (Date.now() - sent.current < 600) return;
        if (Math.abs(now.Time + w.base - clock.read()) > 3) send();
        else {
          clock.follow(now.Time + w.base);
          if (Math.abs((last.current?.volume ?? 0) - w.volume) > 0.02) send();
        }
      } catch {
        // Still loading. The next reading tries again.
        waits += 1;
        if (waits % 40 === 1) send();
      } finally {
        reading = false;
      }
    }, 150);
    return () => {
      open = false;
      clearInterval(timer);
      clock.hold(false);
    };
  }, [clock, send, active, playing, onLive]);

  if (!active || live || !(ad || slow)) return null;
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={1}
      sx={{
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: 8,
        p: 1,
        borderRadius: 1,
        justifyContent: 'center',
        bgcolor: 'rgba(17,20,25,0.88)',
        pointerEvents: 'auto',
      }}
    >
      <Typography variant="caption">
        {ad
          ? 'YouTube is showing an ad. Your edit continues after it.'
          : 'YouTube is not loading this clip. Try Watch this moment.'}
      </Typography>
      {ad?.skip && (
        <Button size="small" onClick={() => call('skip_ad').catch(() => {})}>
          Skip ad
        </Button>
      )}
    </Stack>
  );
}
