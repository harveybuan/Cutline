// Walking the project's bins.
import type { BinItem } from './engine-types';

/** Every entry that is not a bin, however deep it lies. */
export const entriesOf = (list: BinItem[]): BinItem[] =>
  list.flatMap((e) => (e.children ? entriesOf(e.children) : [e]));
/** The files: pictures and sound, not sequences or scripts. */
export const filesOf = (list: BinItem[]) =>
  entriesOf(list).filter((e) => !/^(Sequence|Script|Bin)$/.test(e.type));
