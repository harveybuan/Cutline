// The timeline's tools and which one is in hand. Kept apart from the toolbar so that the keys can
// choose one and Node can read this file.
import type { IconName } from 'src/ui/icon';

import { useSyncExternalStore } from 'react';

import { defineActions } from './pro-actions';

export type ToolName =
  | 'select'
  | 'forward'
  | 'backward'
  | 'ripple'
  | 'roll'
  | 'rate'
  | 'razor'
  | 'slip'
  | 'slide'
  | 'hand'
  | 'zoom'
  | 'remix';

/** `key` is the first key; the user can choose another. */
export const TOOLS: { name: ToolName; label: string; key?: string; icon: IconName }[] = [
  {
    name: 'select',
    label: 'Selection',
    key: 'V',
    icon: 'material-symbols:arrow-selector-tool-outline',
  },
  {
    name: 'forward',
    label: 'Track Select Forward',
    key: 'A',
    icon: 'material-symbols:keyboard-double-arrow-right-rounded',
  },
  {
    name: 'backward',
    label: 'Track Select Backward',
    key: 'Shift+A',
    icon: 'material-symbols:keyboard-double-arrow-left-rounded',
  },
  { name: 'ripple', label: 'Ripple', key: 'B', icon: 'material-symbols:start-rounded' },
  { name: 'roll', label: 'Rolling', key: 'N', icon: 'material-symbols:swap-horiz-rounded' },
  { name: 'rate', label: 'Rate Stretch', key: 'R', icon: 'material-symbols:speed-outline-rounded' },
  { name: 'razor', label: 'Razor', key: 'C', icon: 'material-symbols:content-cut-rounded' },
  { name: 'slip', label: 'Slip', key: 'Y', icon: 'material-symbols:compare-arrows-rounded' },
  { name: 'slide', label: 'Slide', key: 'U', icon: 'material-symbols:sync-alt-rounded' },
  { name: 'hand', label: 'Hand', key: 'H', icon: 'material-symbols:back-hand-outline-rounded' },
  { name: 'zoom', label: 'Zoom', key: 'Z', icon: 'material-symbols:zoom-in-rounded' },
  // No key: it is for one job, changing how long music lasts.
  { name: 'remix', label: 'Remix', icon: 'material-symbols:queue-music-rounded' },
];

let tool: ToolName = 'select';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const readTool = () => tool;
export const useTool = () => useSyncExternalStore(subscribe, readTool, readTool);
export function pickTool(next: ToolName) {
  tool = next;
  listeners.forEach((fn) => fn());
}

defineActions(
  TOOLS.map((t) => ({
    id: `app.tool.${t.name}` as const,
    label: `${t.label} tool`,
    key: t.key,
    run: () => pickTool(t.name),
  }))
);
