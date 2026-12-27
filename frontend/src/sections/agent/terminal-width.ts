// How wide the terminal beside the editor is. Pure but for its storage, so Node can test it.

const KEY = 'cutline.terminal.width';
/** Its title and buttons still fit on one line. */
export const NARROWEST = 360;
/** The least room the editor keeps beside the terminal. */
export const EDITOR = 640;
/** With less room than this, the editor puts its right-hand panels away. */
const COLUMNS = 1000;

/** The width on screen. `chosen` is what was dragged to, and 0 lets the window decide. */
export function widthIn(chosen: number, room: number): number {
  const wanted = chosen || Math.min(620, Math.max(400, room * 0.32));
  return Math.round(Math.max(NARROWEST, Math.min(wanted, room - EDITOR)));
}

export const crowded = (open: boolean, width: number, room: number) =>
  open && room - width < COLUMNS;

/** Anything odd in storage lets the window decide. */
export function readWidth(raw: string | null): number {
  const found = Number(raw);
  return Number.isFinite(found) && found > 0 ? found : 0;
}
export const storedWidth = () =>
  readWidth(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
export function keepWidth(chosen: number) {
  try {
    localStorage.setItem(KEY, String(chosen));
  } catch {
    // Without storage the width still holds until the app closes.
  }
}
