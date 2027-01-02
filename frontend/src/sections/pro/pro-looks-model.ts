// The library of looks as the engine lists it, and what the panel and agents show of it.
export type Slot = 'look' | 'camera';
export type LookEntry = {
  id: string;
  name: string;
  folder: string;
  kind: 'file' | 'own' | 'builtin' | 'grade';
  /** Camera tables go before everything else, looks go on the finished picture. */
  slot: Slot;
  favourite: boolean;
};
export type LookFolder = {
  id: string;
  label: string;
  path: string;
  own: boolean;
  missing: boolean;
};
export type LookLibrary = { looks: LookEntry[]; folders: LookFolder[] };
/** Several looks drawn on one picture, side by side. */
export type LookSheet = {
  url: string;
  columns: number;
  cell: [number, number];
  drawn: string[];
  /** Why the others could not be drawn. */
  failed: Record<string, string>;
};
export type Wanted = { slot: Slot; words?: string; folder?: string; favourites?: boolean };

/** As many as fit on one sheet. */
export const PAGE = 24;
/** Pixels between the pictures on a sheet. */
export const GAP = 4;

/** Words find looks wherever they are, because a file's name does not always tell what it is for. */
export function findLooks(looks: LookEntry[], wanted: Wanted) {
  const words = (wanted.words ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return looks.filter((look) => {
    if (wanted.folder && look.folder !== wanted.folder) return false;
    if (wanted.favourites && !look.favourite) return false;
    if (!words.length) return look.slot === wanted.slot;
    const text = `${look.name} ${look.folder}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
/** The folders that hold something for this slot, in the order of the list. */
export const foldersFor = (looks: LookEntry[], slot: Slot) => [
  ...new Set(looks.filter((look) => look.slot === slot).map((look) => look.folder)),
];
export function pageOf<T>(list: T[], page: number) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { pages, at, shown: list.slice(at * PAGE, (at + 1) * PAGE) };
}
/** Where the picture of a look lies on its sheet. */
export function cellOf(sheet: LookSheet, id: string) {
  const i = sheet.drawn.indexOf(id);
  if (i < 0) return undefined;
  const [width, height] = sheet.cell;
  return {
    x: GAP + (i % sheet.columns) * (width + GAP),
    y: GAP + Math.floor(i / sheet.columns) * (height + GAP),
  };
}

type Graded = { effect: string; masks?: unknown[] };
/**
 * The grades of a clip, which the panel can work on: those for the whole picture, and those with
 * masks for an object. A second one of a kind gets a number.
 */
export function gradesOf(effects: Graded[]) {
  const counts = { whole: 0, object: 0 };
  return effects.flatMap((e, index) => {
    if (e.effect !== 'lumetri') return [];
    const object = !!e.masks?.length;
    const count = (counts[object ? 'object' : 'whole'] += 1);
    return [
      {
        index,
        object,
        label: `${object ? 'Object' : 'Whole picture'}${count > 1 ? ` ${count}` : ''}`,
      },
    ];
  });
}
