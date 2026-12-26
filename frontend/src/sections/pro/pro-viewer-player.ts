// Playing the file of the source monitor with sound. Backwards is silent: a player only plays
// forwards, so it is stepped.
import type { RefObject } from 'react';

import { useRef, useState, useEffect, useCallback } from 'react';

export function usePlayer(
  video: RefObject<HTMLVideoElement | null>,
  {
    span,
    loop,
    onStop,
  }: {
    /** Seconds. Playing stays inside, and starts again there when looping. */
    span: [number, number];
    loop: boolean;
    onStop: (time: number) => void;
  }
) {
  const [speed, setSpeed] = useState(0);
  const [time, setTime] = useState(0);
  /** A part that is played once instead of the span, and where to go after it. */
  const part = useRef<{ span: [number, number]; rest?: number; loop?: boolean }>(undefined);
  const latest = useRef({ span, loop, onStop, speed });
  latest.current = { span, loop, onStop, speed };

  const show = useCallback(
    (next: number) => {
      if (video.current) video.current.currentTime = next;
      setTime(next);
    },
    [video]
  );
  /** `report` is off when the file has already changed, so its place means nothing. */
  const stop = useCallback(
    (report = true) => {
      if (!latest.current.speed) return;
      latest.current.speed = 0;
      part.current = undefined;
      setSpeed(0);
      const el = video.current;
      el?.pause();
      if (el && report) latest.current.onStop(el.currentTime);
    },
    [video]
  );
  /** `once` plays a part of its own, from its start unless `here` is set. */
  const play = useCallback(
    (
      next: number,
      once?: { span: [number, number]; rest?: number; loop?: boolean; here?: boolean }
    ) => {
      const el = video.current;
      if (!el) return;
      part.current = once;
      const [from, to] = once?.span ?? latest.current.span;
      // Starting at the end, or outside a loop, begins at the other end.
      const outside = el.currentTime < from - 0.05 || el.currentTime > to - 0.05;
      const over = el.ended || (latest.current.loop ? outside : el.currentTime > to - 0.05);
      if (once && !once.here) el.currentTime = from;
      else if (next > 0 && over) el.currentTime = from;
      if (next < 0 && el.currentTime < from + 0.05) el.currentTime = to;
      latest.current.speed = next;
      setSpeed(next);
      if (next < 0) return el.pause();
      el.playbackRate = next;
      // Slower than half speed is played without sound, as in the edit.
      el.muted = next < 0.5;
      el.play().catch(() => stop());
    },
    [video, stop]
  );

  useEffect(() => {
    if (!speed) return undefined;
    let last = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const el = video.current;
      if (!el) return;
      const [from, to] = part.current?.span ?? latest.current.span;
      const again = part.current ? !!part.current.loop : latest.current.loop;
      let next = el.currentTime;
      if (speed < 0 && !el.seeking) {
        next += (speed * (now - last)) / 1000;
        last = now;
        if (next <= from) next = again ? to : from;
        el.currentTime = next;
      } else if (speed > 0 && again && (next >= to || el.ended)) {
        next = from;
        el.currentTime = from;
        void el.play().catch(() => stop());
      }
      setTime(next);
      if (!again && ((speed < 0 && next <= from) || (speed > 0 && (el.ended || next >= to)))) {
        const rest = part.current?.rest;
        if (rest !== undefined) {
          el.currentTime = rest;
          setTime(rest);
        }
        return stop();
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [speed, video, stop]);

  return { speed, time, play, stop, show };
}
