// Files dragged in from the Finder. The app hears of them, and the timeline may take them.
export type Dragged = { x: number; y: number; paths?: string[] };
const OVER = 'cutline-files-over';
const DROP = 'cutline-files-drop';

/** The pointer moved with files, or left with nothing given. */
export const filesOver = (at?: { x: number; y: number }) =>
  window.dispatchEvent(new CustomEvent(OVER, { detail: at }));
/** Whether something on the page took the files. */
export const filesDropped = (at: Required<Dragged>) =>
  !window.dispatchEvent(new CustomEvent(DROP, { detail: at, cancelable: true }));

export function onFiles(over: (at?: Dragged) => void, drop: (at: Required<Dragged>) => boolean) {
  const moved = (e: Event) => over((e as CustomEvent<Dragged | undefined>).detail);
  const fell = (e: Event) => {
    over(undefined);
    if (drop((e as CustomEvent<Required<Dragged>>).detail)) e.preventDefault();
  };
  window.addEventListener(OVER, moved);
  window.addEventListener(DROP, fell);
  return () => {
    window.removeEventListener(OVER, moved);
    window.removeEventListener(DROP, fell);
  };
}
