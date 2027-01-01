// The monitor's picture area: how large the picture is shown, moving about it when it is larger
// than the area, and everything laid over it.
import type { ReactNode, PointerEvent, RefObject } from 'react';

import { useRef, useState, useEffect, useCallback, useLayoutEffect } from 'react';

import Box from '@mui/material/Box';

import { SlipFrames } from './pro-viewer-slip';
import { dragBy } from './pro-timeline-pointer';
import { Tool } from '../editor/editor-controls';
import { VideoCover, useVideos } from './pro-youtube';
import { Reference, Split } from './pro-viewer-compare';
import { Marks, Ruler, RULER } from './pro-viewer-marks';
import { drawScale, wheelZoom } from './pro-viewer-math';
import { setScale, useEngine, showBefore, setPlayScale } from './engine';
import {
  useHand,
  useSlip,
  useFull,
  setFull,
  colourAt,
  useViewer,
  setViewer,
  usePicking,
  useCompareAt,
  setCompareAt,
  usePickTarget,
} from './pro-viewer';

type Size = { width: number; height: number };

/** `canvas` is the engine's picture; `overlay` draws the handles at the shown size. */
export function Screen({
  size,
  canvas,
  overlay,
  empty,
}: {
  /** The sequence, in its pixels. */
  size: Size;
  canvas: RefObject<HTMLCanvasElement | null>;
  overlay: (width: number, height: number) => ReactNode;
  empty?: ReactNode;
}) {
  const { playing } = useEngine();
  const { zoom, quality, paused, rulers, compare } = useViewer();
  const full = useFull();
  // A live video lies behind the page, which only this window can show.
  const live = useVideos().some((video) => !video.linked);
  /** Filling the window, when the screen itself cannot be had. */
  const [filled, setFilled] = useState(false);
  const hand = useHand();
  const slip = useSlip();
  const picking = usePicking();
  const at = useCompareAt();
  const area = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  usePickTarget();
  const before = compare === 'grade' ? at : undefined;
  useEffect(() => {
    if (before === undefined) return undefined;
    void showBefore(before);
    return undefined;
  }, [before]);
  useEffect(
    () => () => {
      if (compare === 'grade') void showBefore();
    },
    [compare]
  );

  const edge = rulers ? RULER : 0;
  const beside = compare === 'side' ? 2 : 1;
  const fit = Math.max(
    0,
    Math.min((room.width - edge) / (size.width * beside), (room.height - edge) / size.height)
  );
  const scale = zoom === 'fit' ? fit : zoom;
  const shown = { width: size.width * scale, height: size.height * scale };

  useEffect(() => {
    if (!area.current) return undefined;
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setRoom({ width: contentRect.width, height: contentRect.height })
    );
    observer.observe(area.current);
    return () => observer.disconnect();
  }, []);
  // A new drawing size stops playback, so it waits until the picture stands still.
  useEffect(() => {
    if (!scale) return;
    const pixels = scale * window.devicePixelRatio;
    setPlayScale(drawScale(quality, pixels, size.width, size.height));
    if (!playing) setScale(drawScale(paused, pixels, size.width, size.height));
  }, [playing, scale, quality, paused, size.width, size.height]);

  useEffect(() => {
    const el = area.current;
    if (!full || !el) return undefined;
    // The panel may be in a window of its own.
    const page = el.ownerDocument;
    let open = true;
    const fill = () => {
      if (open) setFilled(true);
    };
    if (live || !el.requestFullscreen) fill();
    else el.requestFullscreen().catch(fill);
    // Space and the shuttle keys are heard from here as from anywhere.
    el.focus();
    const changed = () => {
      if (page.fullscreenElement !== el) setFull(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setFull(false);
    };
    page.addEventListener('fullscreenchange', changed);
    window.addEventListener('keydown', escape);
    return () => {
      open = false;
      setFilled(false);
      page.removeEventListener('fullscreenchange', changed);
      window.removeEventListener('keydown', escape);
      if (page.fullscreenElement === el) void page.exitFullscreen().catch(() => {});
    };
  }, [full, live]);
  // Leaving the edit's monitor leaves full screen too.
  useEffect(() => () => setFull(false), []);

  /** Where the picture starts inside the scrolling area, for the rulers. */
  const measure = () => {
    if (!rulers || !scroller.current || !picture.current) return;
    const outer = scroller.current.getBoundingClientRect();
    const inner = picture.current.getBoundingClientRect();
    const [x, y] = [inner.left - outer.left, inner.top - outer.top];
    setOrigin((old) => (old.x === x && old.y === y ? old : { x, y }));
  };
  useLayoutEffect(measure);

  /** The place of the picture that has to stay under the pointer while zooming. */
  const anchor = useRef<{ x: number; y: number; clientX: number; clientY: number }>(undefined);
  useLayoutEffect(() => {
    const keep = anchor.current;
    anchor.current = undefined;
    if (!keep || !scroller.current || !picture.current) return;
    const box = picture.current.getBoundingClientRect();
    scroller.current.scrollLeft += box.left + keep.x * scale - keep.clientX;
    scroller.current.scrollTop += box.top + keep.y * scale - keep.clientY;
  }, [scale]);

  const latest = useRef({ scale, fit });
  latest.current = { scale, fit };
  useEffect(() => {
    const el = scroller.current;
    // React's wheel events cannot stop the page from zooming, so this one is added by hand.
    const wheel = (e: WheelEvent) => {
      if ((!e.metaKey && !e.ctrlKey) || !picture.current) return;
      e.preventDefault();
      const now = latest.current;
      const next = wheelZoom(now.scale, e.deltaY, now.fit);
      if (next === now.scale) return;
      const box = picture.current.getBoundingClientRect();
      const { clientX, clientY } = e;
      anchor.current = {
        x: (clientX - box.left) / now.scale,
        y: (clientY - box.top) / now.scale,
        clientX,
        clientY,
      };
      now.scale = next;
      setViewer({ zoom: next });
    };
    el?.addEventListener('wheel', wheel, { passive: false });
    return () => el?.removeEventListener('wheel', wheel);
  }, []);

  // The colour picker takes the keyboard, so Enter works.
  const focus = useCallback((el: HTMLDivElement | null) => el?.focus(), []);
  const pan = (e: PointerEvent) => {
    if (e.button !== 1 && !(hand && e.button === 0)) return;
    const el = scroller.current!;
    const [left, top] = [el.scrollLeft, el.scrollTop];
    dragBy(e, {
      done: () => {},
      move: ({ dx, dy }) => {
        el.scrollLeft = left - dx;
        el.scrollTop = top - dy;
      },
    });
  };
  const pick = (clientX: number, clientY: number) => {
    const box = picture.current!.getBoundingClientRect();
    picking?.done(colourAt((clientX - box.left) / box.width, (clientY - box.top) / box.height));
  };

  return (
    <Box
      ref={area}
      tabIndex={-1}
      sx={{
        flex: 1,
        minHeight: 0,
        position: 'relative',
        overflow: 'hidden',
        ...(full && { bgcolor: '#000' }),
        ...(filled && { position: 'fixed', inset: 0, zIndex: 1250 }),
      }}
    >
      <Box
        ref={scroller}
        data-viewport=""
        onScroll={measure}
        onPointerDownCapture={pan}
        sx={{
          position: 'absolute',
          top: edge,
          left: edge,
          right: 0,
          bottom: 0,
          display: 'flex',
          overflow: zoom === 'fit' ? 'hidden' : 'auto',
          // While the hand is on, nothing on the picture takes the pointer.
          ...(hand && { cursor: 'grab', '& *': { pointerEvents: 'none !important' } }),
        }}
      >
        <Box sx={{ m: 'auto', display: 'flex', gap: '2px' }}>
          {compare === 'side' && (
            <Box sx={{ position: 'relative', flexShrink: 0, bgcolor: '#000' }} style={shown}>
              <Reference />
            </Box>
          )}
          <Box
            ref={picture}
            sx={{ position: 'relative', flexShrink: 0, bgcolor: '#000' }}
            style={shown}
          >
            <canvas
              ref={canvas}
              aria-label="Picture of the edit"
              style={{ width: '100%', height: '100%', display: 'block' }}
            />
            {compare !== 'off' && compare !== 'side' && (
              <Split
                before={compare === 'grade'}
                across={compare !== 'horizontal'}
                at={at}
                onMove={setCompareAt}
                picture={picture}
              />
            )}
            {scale > 0 && overlay(shown.width, shown.height)}
            {scale > 0 && <Marks size={size} zoom={scale} picture={picture} />}
            <VideoCover />
            {empty}
            {picking && (
              <Box
                role="button"
                tabIndex={0}
                ref={focus}
                aria-label="Click the picture to take its colour. Escape cancels."
                onClick={(e) => pick(e.clientX, e.clientY)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  const box = picture.current!.getBoundingClientRect();
                  pick(box.left + box.width / 2, box.top + box.height / 2);
                }}
                sx={{ position: 'absolute', inset: 0, zIndex: 2, cursor: 'crosshair' }}
              />
            )}
          </Box>
        </Box>
      </Box>
      {rulers && scale > 0 && (
        <>
          <Ruler
            axis="x"
            origin={origin.x}
            length={Math.max(0, room.width - edge)}
            zoom={scale}
            size={size}
            picture={picture}
          />
          <Ruler
            axis="y"
            origin={origin.y}
            length={Math.max(0, room.height - edge)}
            zoom={scale}
            size={size}
            picture={picture}
          />
        </>
      )}
      {slip && <SlipFrames slip={slip} />}
      {full && (
        <Box sx={{ position: 'absolute', top: 8, right: 8, zIndex: 3 }}>
          <Tool
            label="Leave full screen · Esc"
            icon="material-symbols:close-rounded"
            onClick={() => setFull(false)}
          />
        </Box>
      )}
    </Box>
  );
}
