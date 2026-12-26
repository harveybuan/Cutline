// The project panel by keyboard. It listens on the panel, so it acts only while something there
// has focus, and what it takes does not reach the timeline's keys.
import type { RefObject, KeyboardEvent } from 'react';

import { useRef, useEffect } from 'react';

import { target, chosen, panelKey, neighbour, readingOrder } from './pro-bin-keys';

/** What to focus after the next draw: an entry, the first one, or the list of files itself. */
type Wanted = number | 'first' | 'list';

export function useBinKeys({
  panel,
  free,
  shown,
  selected,
  inside,
  select,
  open,
  back,
  remove,
  rename,
}: {
  panel: RefObject<HTMLElement | null>;
  /** Cards lie freely: every arrow steps one card in reading order. */
  free: boolean;
  /** The ids on screen. */
  shown: number[];
  selected: number[];
  /** The bin shown, when it is not the top. */
  inside?: number;
  select: (ids: number[]) => void;
  open: (id: number) => void;
  back: () => void;
  remove: (ids: number[]) => void;
  rename: (id: number) => void;
}) {
  const anchor = useRef<number>(undefined);
  const cursor = useRef<number>(undefined);
  const wanted = useRef<Wanted>(undefined);
  const list = () => panel.current?.querySelector<HTMLElement>('[data-files]');
  const entry = (id: number | 'first') =>
    list()?.querySelector<HTMLElement>(id === 'first' ? '[data-entry]' : `[data-entry="${id}"]`);

  useEffect(() => {
    const next = wanted.current;
    if (next === undefined) return;
    wanted.current = undefined;
    const el = (next === 'list' ? undefined : entry(next)) ?? list();
    el?.focus();
    if (el?.dataset.entry) cursor.current = Number(el.dataset.entry);
  });

  /** A file was clicked. */
  const clicked = (id: number, extend: boolean) => {
    if (!extend) anchor.current = id;
    cursor.current = id;
  };

  const step = (press: string, extend: boolean, current: number | undefined) => {
    const els = [...(list()?.querySelectorAll<HTMLElement>('[data-entry]') ?? [])];
    if (!els.length) return;
    const order = readingOrder(
      els.map((el) => {
        const { left, top } = el.getBoundingClientRect();
        return { id: Number(el.dataset.entry), left, top };
      })
    );
    const columns = free ? 1 : order.columns;
    const rows = Math.floor(list()!.clientHeight / (els[0].offsetHeight || 1));
    const at = target(
      free ? press.replace('ArrowLeft', 'ArrowUp').replace('ArrowRight', 'ArrowDown') : press,
      order.ids.indexOf(current ?? -1),
      order.ids.length,
      columns,
      free ? 10 : Math.max(1, rows) * columns
    );
    const next = order.ids[at];
    if (extend) anchor.current ??= current ?? next;
    else anchor.current = next;
    cursor.current = next;
    select(chosen(order.ids, anchor.current, next, extend));
    entry(next)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const from = event.target as HTMLElement;
    // Menus are drawn elsewhere, and typing keeps its own keys.
    if (!event.currentTarget.contains(from)) return;
    if (from.closest('input:not([type=checkbox]),textarea,[role=combobox]')) return;
    const what = panelKey(event);
    if (!what) return;
    const on = from.closest<HTMLElement>('[data-entry]');
    // Enter on the panel's other buttons presses them.
    if (what === 'open' && !on && from !== list()) return;
    event.preventDefault();
    event.stopPropagation();

    const current = on ? Number(on.dataset.entry) : (cursor.current ?? selected.at(-1));
    const picked = selected.filter((id) => shown.includes(id));
    if (what === 'move') step(event.key, event.shiftKey, current);
    else if (what === 'open') {
      if (current !== undefined && shown.includes(current)) {
        wanted.current = 'first';
        open(current);
      }
    } else if (what === 'back') {
      if (inside === undefined) return;
      wanted.current = inside;
      cursor.current = inside;
      back();
    } else if (what === 'rename') {
      const id = on || picked.length !== 1 ? current : picked[0];
      if (id !== undefined && shown.includes(id)) rename(id);
    } else if (picked.length) {
      // So that the keys stay in the panel when what had focus is gone.
      wanted.current = neighbour(shown, picked) ?? 'list';
      cursor.current = undefined;
      anchor.current = undefined;
      remove(picked);
    }
  };

  return {
    onKeyDown,
    clicked,
    anchor,
    focusLater: (next: Wanted) => {
      wanted.current = next;
    },
  };
}
