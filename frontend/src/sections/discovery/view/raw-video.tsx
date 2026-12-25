// Plays YouTube clips as plain moving video, in native views behind the page. The stage opens a
// clear area over them. Two take turns: while one plays, the other waits on the first frame of the
// next clip, so a cut is only a change of view.
import type { Clip, Asset } from '../../studio/types';
import type { Box as Area } from '../../editor/editor-hole';
import type { EditorClock } from '../../editor/editor-clock';

import { useRef, useState, useEffect, useLayoutEffect } from 'react';

import { Stack, Button, Typography } from '@mui/material';

import { VideoDeck } from '../video-deck';
import { call } from '../../studio/studio-api';
import { clamp } from '../../editor/editor-timeline';

/** A clip, and where its whole picture lies in page pixels. */
export type Showing = {
  clip: Clip;
  asset: Asset;
  area: Area;
  /** How loud it is at a time on the timeline. */
  volume: (time: number) => number;
};
type Props = {
  clock: EditorClock;
  now?: Showing;
  next?: Showing;
  time: number;
  playing: boolean;
  live: boolean;
  onLive: (live: boolean) => void;
};
/** Turns a time on the timeline into a time in the YouTube video. */
const shiftOf = ({ clip, asset }: Showing) => clip.Offset - (asset.Shift ?? 0) - clip.Start;

export function RawVideo({ clock, now, next, time, playing, live, onLive }: Props) {
  const [decks] = useState(() => [new VideoDeck(0), new VideoDeck(1)]);
  const front = useRef(0);
  const [ad, setAd] = useState<{ skip: boolean }>();
  const [slow, setSlow] = useState(false);
  const showing = useRef(now);
  showing.current = now;

  // At a cut, before anything is drawn: turn to the video that already waits there.
  const id = now?.asset.YouTube ?? '';
  const clipId = now?.clip.Id ?? '';
  useLayoutEffect(() => {
    if (!clipId) {
      // The clip is over. Nothing else would stop its sound.
      decks[front.current].rest();
      onLive(false);
      return;
    }
    const waiting = decks[1 - front.current];
    if (decks[front.current].clip !== clipId && waiting.waitsFor(clipId)) {
      const old = decks[front.current];
      front.current = waiting.slot;
      call('show_player', { slot: waiting.slot }).catch(() => {});
      old.rest();
    }
    const deck = decks[front.current];
    deck.clip = clipId;
    // While a video looks for its new place it keeps its last frame, which beats a cover picture.
    onLive(deck.shows(id));
  }, [decks, clipId, id, onLive]);

  // The video in front follows the playhead. While playing it runs by itself.
  const shift = now ? shiftOf(now) : 0;
  const frame = playing ? 0 : time;
  useEffect(() => {
    const at = showing.current;
    if (!at) return;
    const deck = decks[front.current];
    const [from, to] = [at.clip.Start, at.clip.Start + at.clip.Duration];
    deck.wish = {
      id,
      play: playing,
      volume: Math.min(1, at.volume(playing ? clock.read() : frame)),
      time: () => clamp(playing ? clock.read() : frame, from, to) + shift,
    };
    deck.send();
  }, [decks, clock, clipId, id, shift, playing, frame]);
  const area = now && [now.area.left, now.area.top, now.area.width, now.area.height].join();
  useEffect(() => {
    if (area) decks[front.current].place(showing.current!.area);
  }, [decks, area, clipId]);

  // The other one gets ready for the next cut.
  const ahead = useRef(next);
  ahead.current = next;
  const nextId = next?.clip.Id ?? '';
  const nextTime = next ? shiftOf(next) + next.clip.Start : 0;
  const nextArea =
    next && [next.area.left, next.area.top, next.area.width, next.area.height].join();
  useEffect(() => {
    const at = ahead.current;
    if (!at) return;
    const deck = decks[clipId ? 1 - front.current : front.current];
    deck.place(at.area);
    deck.park(at.clip.Id, at.asset.YouTube!, nextTime);
  }, [decks, clipId, nextId, nextTime, nextArea, playing]);
  useEffect(() => {
    const at = ahead.current;
    if (playing && at)
      decks[clipId ? 1 - front.current : front.current].approach(at.clip.Start - time);
  }, [decks, clipId, playing, time]);

  useEffect(
    () => () => {
      decks.forEach((deck) => deck.close());
    },
    [decks]
  );

  const active = !!now;
  useEffect(() => {
    let open = true;
    let reading = false;
    if (active && playing) clock.hold(!decks[front.current].shows(showing.current!.asset.YouTube!));
    const timer = setInterval(async () => {
      if (reading) return;
      reading = true;
      try {
        const slot = front.current;
        const deck = decks[slot];
        const [here] = await Promise.all([deck.read(), decks[1 - slot].read()]);
        const at = showing.current;
        // A cut can happen while waiting for the answers. They were about the old clip then.
        if (!open || !at || slot !== front.current || deck.clip !== at.clip.Id) return;
        const { state } = deck;
        setAd(here && state?.Ad ? { skip: state.Skip } : undefined);
        setSlow(deck.waits > 100 && !state?.Ad);
        onLive(here && deck.shows(at.asset.YouTube!));
        if (!playing) return;
        clock.hold(!here || !state!.Playing);
        if (!here) return;
        if (!state!.Playing) {
          if (deck.waits % 10 === 9) deck.send();
          return;
        }
        // A jump takes a moment to show. Until then the video still reports the old place.
        if (Date.now() - deck.sentAt < 500) return;
        const reached = state!.Time - shiftOf(at);
        if (Math.abs(reached - clock.read()) > 3) deck.send();
        else {
          // Never back over the cut, or the clip before it would return for a moment.
          clock.follow(Math.max(reached, at.clip.Start));
          const volume = Math.min(1, at.volume(clock.read()));
          if (Math.abs(deck.sentVolume - volume) > 0.02) {
            deck.wish = { ...deck.wish!, volume };
            deck.send();
          }
        }
      } finally {
        reading = false;
      }
    }, 120);
    return () => {
      open = false;
      clearInterval(timer);
      clock.hold(false);
    };
  }, [decks, clock, active, playing, onLive]);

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
        <Button
          size="small"
          onClick={() => call('skip_ad', { slot: front.current }).catch(() => {})}
        >
          Skip ad
        </Button>
      )}
    </Stack>
  );
}
