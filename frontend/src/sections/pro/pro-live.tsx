// Plays a YouTube video that has no file yet inside the full edit. The video runs in a native view
// behind the page, as in the simple editor. The page opens a clear area over it, and the engine's
// picture without that clip is drawn on top, so titles and graphics stay visible.
import type { RefObject } from 'react';
import type { Sequence } from './engine-types';
import type { Area, Video, Waiting } from './pro-lineup';
import type { EditorClock } from '../editor/editor-clock';

import { createPortal } from 'react-dom';
import { useRef, useMemo, useState, useEffect } from 'react';

import { asClip, lineUp, overlap } from './pro-lineup';
import { RawVideo } from '../discovery/view/raw-video';
import { around, visiblePart } from '../editor/editor-hole';
import {
  ask,
  read,
  seek,
  useClip,
  onPicture,
  useEngine,
  usePlayhead,
  resume,
  readPlayhead,
} from './engine';

/**
 * The player asks the clock to wait while YouTube loads. The engine has the clock here, so it is
 * paused and started again without the page showing it.
 */
class EngineClock {
  private held = false;
  private corrected = 0;
  read = readPlayhead;
  hold = (held: boolean) => {
    if (held === this.held) return;
    this.held = held;
    // Stopping would end a voice recording, and no wait is worth losing what is being said.
    if (!read().playing || read().taking) return;
    if (held) void ask('pause').catch(() => {});
    else void resume();
  };
  follow = (time: number) => {
    // Every correction is heard as a small jump, so only a clear difference is worth one.
    if (this.held || !read().playing || read().taking) return;
    if (Math.abs(time - readPlayhead()) < 0.35) return;
    if (Date.now() - this.corrected < 2500) return;
    this.corrected = Date.now();
    void seek(time).then(() => resume());
  };
}
const NOWHERE: Area = { left: 0, top: 0, width: 0, height: 0 };
const same = (a: Area, b: Area) =>
  a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
const areaOf = (el: Element): Area => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
};

export function LiveVideo({
  sequence,
  videos,
  frame,
  live,
  onLive,
}: {
  sequence: Sequence;
  videos: Video[];
  /** The element that has the place and size of the picture. */
  frame: RefObject<HTMLElement | null>;
  live: boolean;
  onLive: (live: boolean) => void;
}) {
  const time = usePlayhead();
  const { playing, previewing } = useEngine();
  const [clock] = useState(() => new EngineClock() as unknown as EditorClock);
  /** Where the picture lies, and the window it is seen through. Enlarged, it reaches past that. */
  const [spot, setSpot] = useState(NOWHERE);
  const [view, setView] = useState(NOWHERE);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { now, next } = lineUp(sequence, videos, time);
  const detail = useClip(now?.clip.clip);

  useEffect(() => {
    const follow = () => {
      const el = frame.current;
      if (!el) return;
      const box = areaOf(el);
      const window = el.closest('[data-viewport]');
      const seen = window ? areaOf(window) : box;
      setSpot((old) => (same(old, box) ? old : box));
      setView((old) => (same(old, seen) ? old : seen));
    };
    follow();
    const timer = setInterval(follow, 120);
    return () => clearInterval(timer);
  }, [frame]);
  useEffect(
    () =>
      onPicture((picture) => {
        const el = canvas.current;
        if (!el) return;
        const { width, height } = picture;
        if (el.width !== width || el.height !== height) Object.assign(el, { width, height });
        el.getContext('2d')?.putImageData(picture, 0, 0);
      }),
    []
  );
  // The engine leaves the video out of its picture only while the real one is there.
  useEffect(() => {
    if (!live) return undefined;
    const redraw = () => (read().playing ? undefined : seek(readPlayhead()));
    const set = (on: boolean) =>
      void ask('live', { on })
        .then(redraw)
        .catch(() => {});
    set(true);
    return () => set(false);
  }, [live]);

  const { width, height } = sequence.settings;
  const motion = detail && detail.clip.id === now?.clip.clip ? detail.now[0] : undefined;
  const whole = useMemo(() => {
    const at = motion?.position && 'Vec2' in motion.position ? motion.position.Vec2 : undefined;
    const [x, y] = !at ? [width / 2, height / 2] : Array.isArray(at) ? at : [at.x, at.y];
    const scale = (motion?.scale && 'Float' in motion.scale ? motion.scale.Float : 100) / 100;
    const [w, h] = [(1920 * scale) / width, (1080 * scale) / height];
    return { left: x / width - w / 2, top: y / height - h / 2, width: w, height: h };
  }, [motion, width, height]);
  const onPage = (box: typeof whole) => ({
    left: spot.left + box.left * spot.width,
    top: spot.top + box.top * spot.height,
    width: box.width * spot.width,
    height: box.height * spot.height,
  });
  const showing = (item?: Waiting) => {
    if (!item || !spot.width) return undefined;
    const quiet = sequence.audio.some(
      (t) => t.muted && t.items.some((c) => c.link !== null && c.link === item.clip.link)
    );
    return { ...asClip(item), area: onPage(whole), volume: () => (quiet ? 0 : 1) };
  };
  // Never past the viewer, or the clear area would reach the timeline and the panels.
  const hole = live && now ? overlap(onPage(visiblePart(whole)), view) : undefined;
  const cut = hole && around(hole, 'px');
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('[data-app]');
    if (!page || !cut) return undefined;
    page.style.clipPath = cut;
    const under = [document.documentElement, document.body];
    under.forEach((el) => el.style.setProperty('background', 'transparent', 'important'));
    return () => {
      page.style.clipPath = '';
      under.forEach((el) => el.style.removeProperty('background'));
    };
  }, [cut]);

  return createPortal(
    <div
      style={{
        ...view,
        zIndex: 1,
        position: 'fixed',
        overflow: 'hidden',
        // Handles on the picture belong to the page below.
        pointerEvents: 'none',
      }}
    >
      <canvas
        ref={canvas}
        aria-hidden
        style={{
          position: 'absolute',
          left: spot.left - view.left,
          top: spot.top - view.top,
          width: spot.width,
          height: spot.height,
          display: live && now ? 'block' : 'none',
        }}
      />
      <RawVideo
        clock={clock}
        now={showing(now)}
        next={showing(next)}
        time={time}
        playing={playing && !previewing}
        live={live}
        onLive={onLive}
      />
    </div>,
    document.body
  );
}
