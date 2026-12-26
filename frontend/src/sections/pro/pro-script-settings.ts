// How the script reads, and the order of its tabs, remembered in this computer's storage.

export const RANGES = {
  textSize: [9, 24, 13],
  rowSpacing: [0, 12, 2],
  leftMargin: [28, 200, 36],
  /** Width of the text column, in hundredths of the panel. */
  wrap: [30, 100, 55],
  pictureWidth: [64, 192, 112],
  lineWidth: [2, 12, 4],
  lineDistance: [2, 10, 3],
} as const;
export const SWITCHES = {
  keepPictures: true,
  shading: false,
  lineNumbers: true,
  pageNumbers: true,
} as const;

export type Settings = Record<keyof typeof RANGES, number> &
  Record<keyof typeof SWITCHES, boolean> & { pen: string };

/** Anything missing, odd or out of range falls back to what it was at first. */
export function readSettings(text: string | null): Settings {
  let found: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(text ?? '{}');
    if (value && typeof value === 'object') found = value as Record<string, unknown>;
  } catch {
    // Damaged storage is the same as none.
  }
  const out: Record<string, unknown> = {
    pen: typeof found.pen === 'string' ? found.pen : 'Yellow',
  };
  for (const [key, [low, high, start]] of Object.entries(RANGES)) {
    const value = found[key];
    out[key] =
      typeof value === 'number' && Number.isFinite(value)
        ? Math.min(high, Math.max(low, value))
        : start;
  }
  for (const [key, start] of Object.entries(SWITCHES))
    out[key] = typeof found[key] === 'boolean' ? found[key] : start;
  return out as Settings;
}

/** Seconds played before a cue, as the engine keeps it. */
export const preroll = (value: number) =>
  Number.isFinite(value) ? Math.round(Math.min(5, Math.max(0, value)) * 10) / 10 : 0.5;

/** The remembered order, without scripts that are gone; new ones go at the end. */
export function orderTabs(items: number[], saved: string | null) {
  let kept: unknown = [];
  try {
    kept = JSON.parse(saved ?? '[]');
  } catch {
    // As above.
  }
  const order = (Array.isArray(kept) ? kept : []).filter(
    (id, at, all): id is number => items.includes(id) && all.indexOf(id) === at
  );
  return [...order, ...items.filter((id) => !order.includes(id))];
}
/** Put a tab at a place, counted from the left. */
export function moveTab(order: number[], id: number, to: number) {
  if (!order.includes(id)) return order;
  const rest = order.filter((o) => o !== id);
  rest.splice(Math.min(rest.length, Math.max(0, to)), 0, id);
  return rest;
}
