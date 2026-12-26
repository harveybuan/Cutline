// Which panel of the full editor sits where. Pure, so Node can test it.

export const GROUPS = ['left', 'stage', 'right'] as const;
export type Group = (typeof GROUPS)[number];

// Every panel, in its usual order. A new panel is a line here and its body in pro-editor.tsx.
// The pictures of the middle group stay there; all others can go to either side.
export const PANELS = [
  { id: 'media', label: 'Media', home: 'left' },
  { id: 'browse', label: 'Browse', home: 'left' },
  { id: 'effects', label: 'Effects', home: 'left' },
  { id: 'graphics', label: 'Titles', home: 'left' },
  { id: 'text', label: 'Text', home: 'left' },
  { id: 'markers', label: 'Markers', home: 'left' },
  { id: 'info', label: 'Info', home: 'left' },
  { id: 'history', label: 'History', home: 'left' },
  { id: 'script', label: 'Script', home: 'left' },
  { id: 'media2', label: 'Media 2', home: 'left' },
  { id: 'media3', label: 'Media 3', home: 'left' },
  { id: 'learn', label: 'Learn', home: 'left' },
  { id: 'youtube', label: 'YouTube', home: 'stage' },
  { id: 'source', label: 'Source', home: 'stage' },
  { id: 'edit', label: 'Your edit', home: 'stage' },
  { id: 'trim', label: 'Trim', home: 'stage' },
  { id: 'cameras', label: 'Cameras', home: 'stage' },
  { id: 'controls', label: 'Controls', home: 'right' },
  { id: 'masks', label: 'Masks', home: 'right' },
  { id: 'color', label: 'Colour', home: 'right' },
  { id: 'sound', label: 'Sound', home: 'right' },
  { id: 'mixer', label: 'Mixer', home: 'right' },
  { id: 'scopes', label: 'Scopes', home: 'right' },
  { id: 'reference', label: 'Reference', home: 'right' },
  { id: 'timecode', label: 'Timecode', home: 'right' },
  { id: 'notes', label: 'Notes', home: 'right' },
] as const satisfies readonly { id: string; label: string; home: Group }[];
export type PanelId = (typeof PANELS)[number]['id'];
/** Not everybody needs these, so they wait in the list of panels. */
export const SELDOM: string[] = ['media2', 'media3', 'learn', 'reference', 'timecode', 'notes'];

export type Arrangement = {
  /** The open panel of each group. */
  left: string;
  right: string;
  stage: string;
  /** Every panel, closed ones too, so that they come back where they were. */
  groups: Record<Group, string[]>;
  closed: string[];
};

const found = (id: unknown) => PANELS.find((p) => p.id === id);
export const labelOf = (id: string) => found(id)?.label ?? id;
export const canGo = (id: string, group: Group) => {
  const panel = found(id);
  return Boolean(panel) && (panel!.home === 'stage') === (group === 'stage');
};

/** Groups read from storage: unknown panels are dropped, missing ones go to their usual group. */
export function tidyGroups(stored: unknown): Record<Group, string[]> {
  const from = (stored ?? {}) as Partial<Record<Group, unknown>>;
  const groups: Record<Group, string[]> = { left: [], stage: [], right: [] };
  const seen = new Set<string>();
  for (const group of GROUPS) {
    const list = from[group];
    for (const id of Array.isArray(list) ? list : []) {
      if (typeof id !== 'string' || seen.has(id) || !canGo(id, group)) continue;
      seen.add(id);
      groups[group].push(id);
    }
  }
  for (const panel of PANELS) if (!seen.has(panel.id)) groups[panel.home].push(panel.id);
  return groups;
}
export const tidyClosed = (stored: unknown): string[] =>
  Array.isArray(stored)
    ? [...new Set(stored.filter((id): id is string => typeof id === 'string' && !!found(id)))]
    : [];

export const groupOf = (layout: Arrangement, id: string) =>
  GROUPS.find((group) => layout.groups[group].includes(id));

/** The tabs of a group. In a narrow editor the right ones are listed after the left ones. */
export function visible(layout: Arrangement, group: Group, narrow = false): string[] {
  if (narrow && group === 'right') return [];
  const all =
    narrow && group === 'left'
      ? [...layout.groups.left, ...layout.groups.right]
      : layout.groups[group];
  return all.filter((id) => !layout.closed.includes(id));
}

/** The tab to show: the wanted one if it is there, else the first. Empty when all are closed. */
export function openIn(layout: Arrangement, group: Group, wanted = layout[group], narrow = false) {
  const tabs = visible(layout, group, narrow);
  return tabs.includes(wanted) ? wanted : (tabs[0] ?? '');
}

/** The group's open tab once `id` has left it. */
function after(layout: Arrangement, group: Group, id: string) {
  if (layout[group] !== id) return layout[group];
  const tabs = layout.groups[group].filter((t) => t === id || !layout.closed.includes(t));
  const at = tabs.indexOf(id);
  return tabs[at + 1] ?? tabs[at - 1] ?? id;
}

export function showPanel<L extends Arrangement>(layout: L, id: string): L {
  const group = groupOf(layout, id);
  if (!group) return layout;
  return { ...layout, [group]: id, closed: layout.closed.filter((c) => c !== id) };
}

export function closePanel<L extends Arrangement>(layout: L, id: string): L {
  const group = groupOf(layout, id);
  if (!group || layout.closed.includes(id)) return layout;
  return { ...layout, [group]: after(layout, group, id), closed: [...layout.closed, id] };
}

/** Put a panel in a group before another one, or at the end, and open it there. */
export function place<L extends Arrangement>(
  layout: L,
  id: string,
  group: Group,
  before: string | null
): L {
  const from = groupOf(layout, id);
  if (!from || !canGo(id, group) || before === id) return layout;
  const rest = layout.groups[group].filter((t) => t !== id);
  const at = before === null ? -1 : rest.indexOf(before);
  const to = at < 0 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)];
  if (from === group && to.join() === layout.groups[group].join()) return layout;
  return {
    ...layout,
    ...(from !== group && { [from]: after(layout, from, id) }),
    [group]: id,
    groups: {
      ...layout.groups,
      [from]: layout.groups[from].filter((t) => t !== id),
      [group]: to,
    },
    closed: layout.closed.filter((c) => c !== id),
  };
}

/** One place left or right among the tabs shown. */
export function step<L extends Arrangement>(layout: L, id: string, by: 1 | -1): L {
  const group = groupOf(layout, id);
  if (!group) return layout;
  const tabs = visible(layout, group);
  const at = tabs.indexOf(id);
  const next = tabs[at + by];
  if (at < 0 || !next) return layout;
  const list = layout.groups[group];
  return place(layout, id, group, by < 0 ? next : (list[list.indexOf(next) + 1] ?? null));
}

export function otherSide<L extends Arrangement>(layout: L, id: string): L {
  const from = groupOf(layout, id);
  if (!from || from === 'stage') return layout;
  return place(layout, id, from === 'left' ? 'right' : 'left', null);
}
