// What the Script panel reads and remembers.
import type { BinItem } from './engine-types';
import type { Settings } from './pro-script-settings';

import { useState, useEffect } from 'react';

import { filesOf } from './pro-tree';
import { seconds } from './engine-types';
import { query, useEngine, pictureOf, remember } from './engine';
import { frameRate } from './pro-script-model';
import { orderTabs, readSettings } from './pro-script-settings';

const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Without storage the choice still holds until the app closes.
  }
};

export function useScriptSettings() {
  const [settings, set] = useState(() => readSettings(stored('cutline.script-display')));
  const change = (next: Partial<Settings>) =>
    set((old) => {
      const all = { ...old, ...next };
      store('cutline.script-display', JSON.stringify(all));
      return all;
    });
  return [settings, change] as const;
}

const tabsOf = (path?: string | null) => `cutline.script-tabs:${path ?? ''}`;
/** Show a script in its panel, whether the panel is open or not. */
export function openScript(path: string | null | undefined, item: number) {
  store(`${tabsOf(path)}:active`, String(item));
  window.dispatchEvent(new CustomEvent('cutline-panel', { detail: 'script' }));
  window.dispatchEvent(new CustomEvent('cutline-script'));
}
/** The open script and the order of the tabs, kept for each project. */
export function useTabs(items: number[]) {
  const { state } = useEngine();
  const key = tabsOf(state?.path);
  const [, setMoved] = useState(0);
  useEffect(() => {
    const look = () => setMoved((n) => n + 1);
    window.addEventListener('cutline-script', look);
    return () => window.removeEventListener('cutline-script', look);
  }, []);
  const order = orderTabs(items, stored(key));
  const active = Number(stored(`${key}:active`));
  const save = (name: string, value: string) => {
    store(name, value);
    setMoved((n) => n + 1);
  };
  return {
    order,
    active: order.includes(active) ? active : order[0],
    choose: (item: number) => save(`${key}:active`, String(item)),
    reorder: (next: number[]) => save(key, JSON.stringify(next)),
  };
}

export type Logged = {
  take?: string;
  rate: number;
  /** Length in ticks. Zero when the file has none, as a still. */
  length: number;
};
type Details = { fields: { id: string; value: string }[] };

/** The Take logged on each clip, and its frame rate. */
export function useLogged(items: number[]) {
  const { state, project } = useEngine();
  const [found, set] = useState(new Map<number, Logged>());
  const key = [...new Set(items)].sort((a, b) => a - b).join(',');
  useEffect(() => {
    let open = true;
    const list = key ? key.split(',').map(Number) : [];
    const files = filesOf((project?.root.children ?? []) as BinItem[]);
    Promise.all(
      list.map(async (item): Promise<[number, Logged]> => {
        const details = await query<Details>('metadata.get', { item }).catch(() => undefined);
        const value = (id: string) => details?.fields.find((f) => f.id === id)?.value;
        const length = files.find((f) => f.item === item)?.duration ?? 0;
        return [item, { take: value('Take'), rate: frameRate(value('Frame Rate')), length }];
      })
    ).then((all) => open && set(new Map(all)));
    return () => {
      open = false;
    };
  }, [key, state?.revision, project]);
  return found;
}

const pictures = remember<string>(120);
/** The picture of a file at a moment in ticks. Undefined for sound and offline files. */
export function useStill(item: number | undefined, time: number) {
  const { state } = useEngine();
  const [url, set] = useState<string>();
  const key = `${state?.path}:${item}:${time}`;
  useEffect(() => {
    let open = true;
    if (item === undefined) set(undefined);
    else
      pictures(key, () => pictureOf(item, seconds(time), 320).then((p) => p.url))
        .then((next) => open && set(next))
        .catch(() => open && set(undefined));
    return () => {
      open = false;
    };
  }, [key, item, time]);
  return url;
}
