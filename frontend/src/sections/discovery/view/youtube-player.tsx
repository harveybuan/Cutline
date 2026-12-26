// Shows a YouTube clip on the stage at the timeline's playhead, in YouTube's own embedded player.
import type { Clip, Asset } from '../../studio/types';
import type { EditorClock } from '../../editor/editor-clock';

import { useRef, useState, useEffect, useCallback } from 'react';

import { Box, Typography } from '@mui/material';

import { call } from '../../studio/studio-api';
import { useNativeView } from '../native-view';
import { covered } from '../../editor/editor-motion';
import { alpha, clamp } from '../../editor/editor-timeline';

type Cue = { id: string; time: number; play: boolean; volume: number };
type State = { Id: string; Time: number; Playing: boolean; Error: number };
type Props = {
  clock: EditorClock;
  clip?: Clip;
  asset?: Asset;
  canvas: { Width: number; Height: number };
  time: number;
  playing: boolean;
};

export function YouTubePlayer({ clock, clip, asset, canvas, time, playing }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState('');
  const [problem, setProblem] = useState('');
  const id = asset?.YouTube ?? '';
  const blocked = !!id && failed === id;
  useNativeView(box, 'player', !!clip && !blocked, setProblem);

  const want = useRef<(Cue & { base: number }) | undefined>(undefined);
  const target = clip
    ? clip.Offset - (asset?.Shift ?? 0) + clamp(time - clip.Start, 0, clip.Duration)
    : 0;
  want.current = clip && {
    id,
    time: target,
    play: playing,
    volume: clip.Volume * alpha(clip, time),
    base: clip.Start - clip.Offset + (asset?.Shift ?? 0),
  };

  // Dragging the playhead asks for many frames. Send one at a time and always the latest.
  const sending = useRef(false);
  const again = useRef(false);
  const last = useRef<Cue | undefined>(undefined);
  const send = useCallback(async () => {
    if (sending.current) {
      again.current = true;
      return;
    }
    sending.current = true;
    do {
      again.current = false;
      const w = want.current;
      const cue: Cue | undefined = w
        ? { id: w.id, time: w.time, play: w.play, volume: w.volume }
        : last.current && { ...last.current, play: false };
      if (cue) {
        last.current = cue;
        await call('cue_player', cue).catch(() => {});
      }
    } while (again.current);
    sending.current = false;
  }, []);

  // While playing, the player runs by itself and only cuts need a new cue.
  const frame = playing ? 0 : target;
  useEffect(() => {
    send();
  }, [send, id, clip?.Id, playing, frame]);
  useEffect(
    () => () => {
      want.current = undefined;
      send();
    },
    [send]
  );

  const live = !!clip && !blocked;
  const at =
    clip &&
    asset &&
    Object.fromEntries(
      Object.entries(covered(clip, asset, canvas)).map(([side, n]) => [side, n * 100 + '%'])
    );
  useEffect(() => {
    if (!live) return undefined;
    let active = true;
    let reading = false;
    let waits = 0;
    if (playing) clock.hold(true);
    const timer = setInterval(async () => {
      if (reading) return;
      reading = true;
      try {
        const now = await call<State>('player_state');
        const w = want.current;
        if (!active || !w) return;
        if (now.Error && now.Id === w.id) {
          setFailed(w.id);
          return;
        }
        waits = now.Playing ? 0 : waits + 1;
        // The first cue can arrive before the player has loaded, so repeat it now and then.
        if (now.Id !== w.id || (w.play && !now.Playing && waits % 8 === 0)) send();
        if (!w.play || now.Id !== w.id) return;
        clock.hold(!now.Playing);
        if (!now.Playing) return;
        if (Math.abs(now.Time - w.time) > 1) send();
        else clock.follow(now.Time + w.base);
        if (Math.abs((last.current?.volume ?? 0) - w.volume) > 0.02) send();
      } catch {
        // Still loading. The next reading tries again.
      } finally {
        reading = false;
      }
    }, 200);
    return () => {
      active = false;
      clearInterval(timer);
      clock.hold(false);
    };
  }, [clock, send, live, playing]);

  return (
    <Box
      ref={box}
      data-youtube={id}
      sx={{
        position: 'absolute',
        // Placed like any clip, but cut to the canvas, which the native view would leave.
        ...at,
        placeItems: 'center',
        display: clip ? 'grid' : 'none',
        bgcolor: '#000',
      }}
    >
      <Typography variant="body2" color="text.secondary" sx={{ px: 3, textAlign: 'center' }}>
        {blocked
          ? 'YouTube does not allow this video to play here. Link your original to edit it.'
          : problem || 'Loading from YouTube…'}
      </Typography>
    </Box>
  );
}
