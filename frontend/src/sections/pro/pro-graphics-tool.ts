// The tool in hand on the picture. Kept apart from the drawing so that the actions can choose it
// and Node can read this file.
import { useSyncExternalStore } from 'react';

export type ToolId =
  | 'select'
  | 'type'
  | 'type-vertical'
  | 'rectangle'
  | 'ellipse'
  | 'path'
  | 'mask-ellipse'
  | 'mask-box'
  | 'mask-pen'
  | 'mask-object';

type Held = {
  tool: ToolId;
  /** When typing in the chosen text was last asked for. */
  asked: number;
};
let overlay: Held = { tool: 'select', asked: 0 };
const listeners = new Set<() => void>();
const put = (change: Partial<Held>) => {
  overlay = { ...overlay, ...change };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const readOverlay = () => overlay;
export const useOverlay = () => useSyncExternalStore(subscribe, readOverlay, readOverlay);
export const setTool = (tool: ToolId) => put({ tool });
export const askTyping = () => put({ tool: 'select', asked: Date.now() });
/** True once for each asking, and only while it is fresh. */
export function takeTyping(now = Date.now()) {
  const fresh = overlay.asked > 0 && now - overlay.asked < 1500;
  if (overlay.asked) put({ asked: 0 });
  return fresh;
}
