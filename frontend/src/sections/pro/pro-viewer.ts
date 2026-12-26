// What the monitor's viewer keeps: how the picture is shown (remembered on this Mac, not in the
// project), the picture itself for picking colours and comparing, and the slip being dragged.
import type { RefObject } from 'react';
import type { Settings, Template } from './pro-viewer-math';

import { useEffect, useSyncExternalStore } from 'react';

import { hex } from './pro-values';
import { TICKS } from './engine-types';
import { notify, setLoopSpan, read as readEngine } from './engine';
import { paint, average, loopSpan, readSettings, readTemplates } from './pro-viewer-math';

function store<T>(first: () => T) {
  let value: T | undefined;
  const listeners = new Set<() => void>();
  const read = () => (value ??= first());
  const set = (next: T) => {
    value = next;
    listeners.forEach((fn) => fn());
  };
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };
  return { read, set, use: () => useSyncExternalStore(subscribe, read, read) };
}

const KEY = 'cutline.viewer';
const settings = store<Settings>(() =>
  readSettings(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY))
);
export const useViewer = settings.use;
export const readViewer = settings.read;
export function setViewer(change: Partial<Settings>) {
  const next = { ...settings.read(), ...change };
  settings.set(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Without storage the choice still holds until the app closes.
  }
}

const SETS = 'cutline.guide-templates';
const templates = store<Template[]>(() =>
  readTemplates(typeof localStorage === 'undefined' ? null : localStorage.getItem(SETS))
);
export const useTemplates = templates.use;
export function setTemplates(next: Template[]) {
  templates.set(next);
  try {
    localStorage.setItem(SETS, JSON.stringify(next));
  } catch {
    // As above.
  }
}

/** The picture alone, filling the screen or the window. Not remembered. */
const full = store(() => false);
export const useFull = full.use;
export const setFull = full.set;
export const toggleFull = () => full.set(!full.read());

/** The viewer's settings are open. */
const menu = store(() => false);
export const useMenu = menu.use;
export const setMenu = menu.set;

/** Whether the edit starts again when it gets to its end. Not remembered. */
const looping = store(() => false);
export const useLoop = looping.use;
export const readLoop = looping.read;
export const toggleLoop = () => looping.set(!looping.read());
setLoopSpan(() => {
  const { state, sequence } = readEngine();
  if (!looping.read() || !state?.duration || !sequence) return undefined;
  const { num, den } = sequence.settings.frame_rate;
  const mark = (at: number | null) => (at === null ? null : at / TICKS);
  return loopSpan(0, state.duration, mark(sequence.in), mark(sequence.out), num / den);
});

/** The engine's last picture, untouched. */
const picture = store<ImageData | undefined>(() => undefined);
export const readPicture = picture.read;

/**
 * Keep the engine's pixels as they arrive and put them on the canvas the way the viewer shows
 * them. The engine draws on the same context, so only its drawing call is wrapped.
 */
export function useShownPicture(canvas: RefObject<HTMLCanvasElement | null>) {
  const { show, checker } = settings.use();
  useEffect(() => {
    const context = canvas.current?.getContext('2d', { alpha: false });
    if (!context) return undefined;
    const draw = CanvasRenderingContext2D.prototype.putImageData.bind(context);
    const put = (image: ImageData) => {
      const data = paint(image.data, image.width, show, checker);
      draw(
        data === image.data
          ? image
          : new ImageData(data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height),
        0,
        0
      );
    };
    context.putImageData = (image: ImageData) => {
      picture.set(image);
      put(image);
    };
    const last = picture.read();
    if (last && last.width === canvas.current!.width) put(last);
    return () => {
      delete (context as Partial<CanvasRenderingContext2D>).putImageData;
    };
  }, [canvas, show, checker]);
}

/** The picture that others are compared with. */
const reference = store<ImageData | undefined>(() => undefined);
export const useReference = reference.use;
export const readReference = reference.read;
export const takeReference = () => reference.set(picture.read());

/** Where the split between the two lies, 0 to 1. */
const divider = store(() => 0.5);
export const useCompareAt = divider.use;
export const setCompareAt = divider.set;

/** Dragging the picture instead of what is on it. Not remembered. */
const hand = store(() => false);
export const useHand = hand.use;
export const toggleHand = () => hand.set(!hand.read());

type Pick = { done: (colour?: string) => void };
const picking = store<Pick | undefined>(() => undefined);
export const usePicking = picking.use;
let monitors = 0;
/** Whether the picture of the edit is on show. */
export const monitorShown = () => monitors > 0;
/** The monitor says it is there, so a colour can be picked from it. */
export function usePickTarget() {
  useEffect(() => {
    monitors++;
    return () => {
      monitors--;
      picking.read()?.done();
    };
  }, []);
}
/** Ask for a colour from the picture, as hex. Undefined when the user gave up. */
export function pickColour(): Promise<string | undefined> {
  picking.read()?.done();
  if (!monitors || !picture.read()) {
    notify('Show your edit in the monitor to pick a colour from it', true);
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      pick.done();
    };
    const pick: Pick = {
      done: (colour) => {
        window.removeEventListener('keydown', escape, true);
        picking.set(undefined);
        resolve(colour);
      },
    };
    window.addEventListener('keydown', escape, true);
    picking.set(pick);
  });
}
/** The colour at a place of the picture, both from 0 to 1. */
export function colourAt(x: number, y: number) {
  const image = picture.read();
  if (!image) return undefined;
  const at = (part: number, size: number) =>
    Math.min(size - 1, Math.max(0, Math.floor(part * size)));
  const rgb = average(
    image.data,
    image.width,
    image.height,
    at(x, image.width),
    at(y, image.height)
  );
  return hex(rgb.map((n) => n / 255));
}

/** A clip being slipped on the timeline, so the monitor can show the frames at its ends. */
export type Slip = { clip: number; delta: number };
const slipping = store<Slip | undefined>(() => undefined);
export const useSlip = slipping.use;
export function setSlip(next?: Slip) {
  const now = slipping.read();
  if (now?.clip !== next?.clip || now?.delta !== next?.delta) slipping.set(next);
}
