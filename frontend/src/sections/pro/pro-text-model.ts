// What the captions list works out for itself. No React and no engine calls, so Node can test it.
export type Caption = {
  id: number;
  /** Ticks. */
  start: number;
  end: number;
  text: string;
  speaker: string | null;
};
export type CaptionStyle = {
  font: string;
  fontStyle: string;
  size: number;
  color: string;
  background: boolean;
  backgroundColor: string;
  outline: number;
  outlineColor: string;
  anchor: string;
  align: string;
  margin: number;
  lineSpacing: number;
};
export type CaptionTrack = {
  id: number;
  label: string;
  name: string;
  format: string;
  language: string;
  enabled: boolean;
  locked: boolean;
  style: CaptionStyle;
  captions: Caption[];
};

/**
 * What a click on a caption sends to `captions.select`. Command adds or removes one, Shift takes
 * everything from the last clicked one, and a plain click takes only this one.
 */
export function selectInput(
  ids: number[],
  id: number,
  anchor: number | undefined,
  keys: { shift?: boolean; meta?: boolean }
): { captions: number[]; toggle?: boolean } {
  if (keys.meta) return { captions: [id], toggle: true };
  const from = ids.indexOf(anchor ?? id);
  const to = ids.indexOf(id);
  if (!keys.shift || from < 0 || to < 0) return { captions: [id] };
  return { captions: ids.slice(Math.min(from, to), Math.max(from, to) + 1) };
}

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = (search: string, exact: boolean) => new RegExp(escaped(search), exact ? 'g' : 'gi');

/** The captions that hold the searched text, in order. */
export const matches = (captions: Caption[], search: string, exact = false) =>
  search ? captions.filter((c) => pattern(search, exact).test(c.text)) : [];

export const replaced = (value: string, search: string, next: string, exact = false) =>
  search ? value.replace(pattern(search, exact), () => next) : value;

/** The commands that replace a text in these captions. A caption may not be left empty. */
export const replaceSteps = (captions: Caption[], search: string, next: string, exact = false) =>
  matches(captions, search, exact).flatMap((c) => {
    const text = replaced(c.text, search, next, exact);
    return text !== c.text && text.trim()
      ? [{ command: 'captions.setText', input: { caption: c.id, text } }]
      : [];
  });

/** The next or previous place among the found ones, going round at the ends. */
export function step(at: number, direction: 1 | -1, count: number) {
  if (count < 1) return -1;
  if (at < 0) return direction > 0 ? 0 : count - 1;
  return (at + direction + count) % count;
}

/**
 * Where a new caption goes after this one: the gap before the next, at most `most` long. Undefined
 * when there is no room for even a frame or two.
 */
export function gapAfter(captions: Caption[], id: number, most: number, least: number) {
  const at = captions.findIndex((c) => c.id === id);
  if (at < 0) return undefined;
  const start = captions[at].end;
  const length = Math.min(most, (captions[at + 1]?.start ?? Infinity) - start);
  return length >= least ? { time: start, length } : undefined;
}
