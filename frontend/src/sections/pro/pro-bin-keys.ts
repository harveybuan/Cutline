// The project panel by keyboard, and what a drawn frame takes. No page and no engine, so Node can
// test it.
import { between } from './pro-bin-model';

export type PanelKey = 'move' | 'open' | 'back' | 'remove' | 'rename';
const KEYS: Record<string, PanelKey> = {
  ArrowUp: 'move',
  ArrowDown: 'move',
  ArrowLeft: 'move',
  ArrowRight: 'move',
  Home: 'move',
  End: 'move',
  PageUp: 'move',
  PageDown: 'move',
  Enter: 'open',
  Backspace: 'remove',
  Delete: 'remove',
  F2: 'rename',
};

/** Keys with Command, Control or Option stay the app's, so that Undo still works here. */
export const panelKey = (press: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}): PanelKey | undefined => {
  if (press.ctrlKey || press.altKey) return undefined;
  // As in the Finder, Command and the up arrow lead to the enclosing bin.
  if (press.metaKey) return press.key === 'ArrowUp' ? 'back' : undefined;
  return KEYS[press.key];
};

/** The place a key leads to, from `at` (-1 when nothing is chosen). -1 when there is nothing. */
export function target(key: string, at: number, count: number, columns: number, page: number) {
  const last = count - 1;
  if (last < 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  if (at < 0) return /Up|Left/.test(key) ? last : 0;
  const side = columns > 1 ? 1 : 0;
  const step =
    {
      ArrowUp: -columns,
      ArrowDown: columns,
      ArrowLeft: -side,
      ArrowRight: side,
      PageUp: -page,
      PageDown: page,
    }[key] ?? 0;
  if (key.startsWith('Page')) return Math.min(last, Math.max(0, at + step));
  // A row up or down that does not exist leaves the choice where it is.
  const next = at + step;
  return next < 0 || next > last ? at : next;
}

/** What is selected after going to `to`. With Shift, everything from the anchor. */
export const chosen = (ids: number[], anchor: number | undefined, to: number, extend: boolean) =>
  extend ? between(ids, anchor, to) : [to];

/** What to stand on once these are gone: the next one left, else the one before. */
export function neighbour(ids: number[], gone: number[]) {
  const at = ids.findIndex((id) => gone.includes(id));
  const left = (id: number) => !gone.includes(id);
  return ids.slice(at + 1).find(left) ?? ids.slice(0, Math.max(0, at)).reverse().find(left);
}

type Spot = { id: number; left: number; top: number };
/** Row by row from the top, and how many stand in the first row. */
export function readingOrder(boxes: Spot[]) {
  const sorted = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);
  // A few pixels of difference is still one row.
  const first = sorted.filter((box) => box.top - sorted[0].top < 8);
  const rest = sorted.slice(first.length);
  return {
    ids: [...first.sort((a, b) => a.left - b.left), ...rest].map((box) => box.id),
    columns: Math.max(1, first.length),
  };
}

type Point = { x: number; y: number };
export function touched(boxes: (Spot & { width: number; height: number })[], a: Point, b: Point) {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  if (left === right || top === bottom) return [];
  return boxes
    .filter(
      (box) =>
        box.left < right &&
        box.left + box.width > left &&
        box.top < bottom &&
        box.top + box.height > top
    )
    .map((box) => box.id);
}
