// Pure helpers of the project panel: its views, the order of its rows and where a card sits.
export type View = 'list' | 'icon' | 'freeform';
export type Order = { column: string; descending: boolean };
export type Column = { name: string; width: number };
export type PanelView = {
  available: string[];
  hoverScrub: boolean;
  currentPreset: number | null;
  freeform: {
    cardSize: number;
    grid: number;
    showDurations: boolean;
    showNames: boolean;
    snap: boolean;
  };
  view: {
    mode: View;
    iconSize: number;
    columns: Column[];
    sort: Order;
    iconSort: Order;
  };
};
export type Row = { item?: number; bin?: number; name: string; cells?: Record<string, string> };

/** Numbers in names count as numbers: take 2 comes before take 10. */
const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** Bins first, then by a column. Rows without a value come last, whichever way it runs. */
export function sorted<T extends { name: string; children?: unknown }>(
  entries: T[],
  order: Order,
  cell: (entry: T, column: string) => string | undefined
): T[] {
  const text = (e: T) => (order.column === 'Name' ? e.name : (cell(e, order.column) ?? ''));
  return entries
    .map((entry, at) => ({ entry, at, text: text(entry) }))
    .sort((a, b) => {
      if (Boolean(a.entry.children) !== Boolean(b.entry.children)) return a.entry.children ? -1 : 1;
      // Without a column the project's own order holds.
      if (!order.column) return a.at - b.at;
      if (!a.text !== !b.text) return a.text ? -1 : 1;
      return compare(a.text, b.text) * (order.descending ? -1 : 1) || a.at - b.at;
    })
    .map((e) => e.entry);
}

/** A click on a heading: this column upwards, then downwards. */
export const nextOrder = (order: Order, column: string): Order => ({
  column,
  descending: order.column === column && !order.descending,
});

/** The moment under the pointer as it moves across a picture, never past the last frame. */
export function hoverTime(across: number, length: number, frame = 1 / 30) {
  const share = Math.min(1, Math.max(0, across));
  return Math.max(0, Math.min(length - frame, share * length));
}

/** The rows between two, for Shift-click. */
export function between(ids: number[], from: number | undefined, to: number) {
  const [a, b] = [ids.indexOf(from ?? to), ids.indexOf(to)];
  if (b < 0) return [];
  return a < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Cards a drawn frame touches. */
export function framed<T extends { x: number; y: number; size: number }>(
  cards: T[],
  a: { x: number; y: number },
  b: { x: number; y: number }
) {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return cards.filter(
    (c) => c.x < right && c.x + c.size > left && c.y < bottom && c.y + cardHeight(c.size) > top
  );
}
/** The picture is 16:9, with two lines of text under it. */
export const cardHeight = (size: number) => (size * 9) / 16 + 34;
