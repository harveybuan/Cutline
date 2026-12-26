// Where the pictures, take numbers and coverage lines stand on the page. All in pixels.
import type { Doc, Slate } from './pro-script-model';

export type Row = { id: number; top: number; height: number };
export type Sizes = {
  /** Width of the panel: stored places are parts of it. */
  width: number;
  /** Where the text column ends. New setups stand to the right of it. */
  textRight: number;
  pictureWidth: number;
  lineWidth: number;
  /** Points between the outer edges of marks on neighbouring takes. */
  lineDistance: number;
};

export const NUMBER_HEIGHT = 18;
export const markSize = (lineWidth: number) => Math.max(10, lineWidth * 2 + 4);
/** From the middle of one take to the middle of the next. */
export const pitch = (lineWidth: number, lineDistance: number) =>
  Math.max(markSize(lineWidth), 16) + (lineDistance * 4) / 3;
export const pictureHeight = (width: number) => Math.round((width * 9) / 16);

export type PlacedTake = {
  id: number;
  /** Middle of its coverage line. */
  x: number;
  /** First and last row, by index. */
  first: number;
  last: number;
};
export type Placed = {
  slate: Slate;
  left: number;
  width: number;
  top: number;
  /** Lowest point of its coverage. */
  bottom: number;
  /** The row the picture sits above. */
  anchor: number;
  takes: PlacedTake[];
};

/** The picture stands above its row; without a stored place each setup takes a free column. */
export function layout(doc: Doc, rows: Row[], sizes: Sizes) {
  const index = new Map(rows.map((row, at) => [row.id, at]));
  const step = pitch(sizes.lineWidth, sizes.lineDistance);
  const block = pictureHeight(sizes.pictureWidth) + NUMBER_HEIGHT;
  const setups: Placed[] = [];
  for (const slate of doc.slates) {
    const takes = slate.takes.flatMap((take) => {
      const [a, b] = [index.get(take.start_line), index.get(take.end_line)];
      return a === undefined || b === undefined
        ? []
        : [{ id: take.id, x: 0, first: Math.min(a, b), last: Math.max(a, b) }];
    });
    if (!rows.length) continue;
    const first = takes.length ? Math.min(...takes.map((t) => t.first)) : 0;
    const anchor = index.get(slate.thumbnail_line ?? -1) ?? first;
    const width = Math.max(sizes.pictureWidth, takes.length * step);
    const top = Math.max(0, rows[anchor].top - block);
    const lowest = takes.length ? Math.max(...takes.map((t) => t.last)) : anchor;
    const bottom = Math.max(top + block, rows[lowest].top + rows[lowest].height);
    let left: number;
    if (slate.thumbnail_x !== undefined) left = slate.thumbnail_x * sizes.width - width / 2;
    else {
      left = sizes.textRight + 8;
      // Past every setup already there that shares some of its height.
      for (const other of [...setups].sort((a, b) => a.left - b.left))
        if (top < other.bottom && bottom > other.top)
          if (left < other.left + other.width + 8 && left + width + 8 > other.left)
            left = other.left + other.width + 8;
    }
    left = Math.max(0, left);
    const start = left + (width - takes.length * step) / 2;
    takes.forEach((take, at) => {
      take.x = start + (at + 0.5) * step;
    });
    setups.push({ slate, left, width, top, bottom, anchor, takes });
  }
  const end = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].height : 0;
  return {
    setups,
    width: Math.max(sizes.width, ...setups.map((s) => s.left + s.width + 8)),
    height: Math.max(end, ...setups.map((s) => s.bottom)),
  };
}

/** The row at a height on the page: the nearest one above the top or below the bottom. */
export function rowAt(rows: Row[], y: number) {
  if (!rows.length) return undefined;
  const found = rows.findIndex((row) => y < row.top + row.height);
  return found < 0 ? rows.length - 1 : found;
}
/** A dragged picture goes above the row under its bottom edge. */
export const anchorAt = (rows: Row[], bottom: number) => rowAt(rows, bottom + 2);
/** The stored place of a setup whose middle is at `x`. The engine refuses one below nothing. */
export const share = (x: number, width: number) =>
  width > 0 && Number.isFinite(x) ? Math.min(10_000, Math.max(0, x / width)) : 0;

/** Where a picture stands while the page is scrolled, never below the end of its coverage. */
export function pinned(top: number, scroll: number, bottom: number, block: number) {
  return Math.max(top, Math.min(scroll, bottom - block));
}

/** The points of a zigzag down one row, for offscreen passages. */
export function zigzag(height: number, wide: number) {
  const step = 4;
  const count = Math.max(1, Math.ceil(height / step));
  return Array.from({ length: count + 1 }, (_, at) => {
    const x = at % 2 ? wide - 1 : 1;
    return `${x},${Math.min(height, at * step)}`;
  }).join(' ');
}
