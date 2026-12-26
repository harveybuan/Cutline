// Finding words in a script, and the rows that carry a scene or page label.
import type { Line } from './pro-script-model';

export type Hit = { line: number; from: number; to: number };

/** Every place the words stand, top to bottom, without regard to capitals. */
export function findAll(lines: Line[], words: string): Hit[] {
  const needle = words.toLowerCase();
  if (!needle.trim()) return [];
  return lines.flatMap(({ id, text }) => {
    const hay = text.toLowerCase();
    const out: Hit[] = [];
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length))
      out.push({ line: id, from: at, to: at + needle.length });
    return out;
  });
}
/** The next or earlier match, going round at the ends. -1 when there is none. */
export function stepHit(count: number, now: number, direction: 1 | -1) {
  if (!count) return -1;
  if (now < 0 || now >= count) return direction > 0 ? 0 : count - 1;
  return (now + direction + count) % count;
}
export const hitCount = (count: number, now: number, words: string) =>
  !words.trim() ? '' : count ? `${Math.max(0, now) + 1} of ${count}` : 'No matches';

/** A row's text cut where its matches start and end. */
export function pieces(text: string, hits: Hit[]) {
  const out: { text: string; hit?: Hit }[] = [];
  let at = 0;
  for (const hit of hits) {
    if (hit.from > at) out.push({ text: text.slice(at, hit.from) });
    out.push({ text: text.slice(hit.from, hit.to), hit });
    at = hit.to;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** Rows with a label, as choices for jumping. */
export const labelled = (lines: Line[], kind: 'scene' | 'page') =>
  lines.flatMap((l): [string, string][] => (l[kind] ? [[String(l.id), l[kind]!]] : []));
