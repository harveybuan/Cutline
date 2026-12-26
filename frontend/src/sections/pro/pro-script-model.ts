// Pure helpers over a lined script: which takes cover which lines, and where a take's picture
// sits in the edit.
import type { Segment } from './engine-types';

export type Line = { id: number; text: string; scene?: string; page?: string };
export type Mark = { id: number; line: number; source_time: number };
export type Take = {
  id: number;
  source: number;
  source_name: string;
  start_line: number;
  end_line: number;
  color: string;
  marks?: Mark[];
  thumbnail_time?: number;
  offscreen_lines?: number[];
  line_colors?: LineColour[];
};
export type LineColour = { line: number; color: string };
export type Slate = {
  id: number;
  name: string;
  takes: Take[];
  outline_color?: string;
  thumbnail_line?: number;
  /** Middle of the picture and its takes, in widths of the page. */
  thumbnail_x?: number;
};
export type Doc = { lines: Line[]; slates: Slate[] };

/** The lines a take covers, by their place in the script. */
export function covers(lines: Line[], take: Take) {
  const at = (id: number) => lines.findIndex((l) => l.id === id);
  const [from, to] = [at(take.start_line), at(take.end_line)];
  return from < 0 || to < 0
    ? []
    : lines.slice(Math.min(from, to), Math.max(from, to) + 1).map((l) => l.id);
}

/** First and last of the selected lines, in script order. */
export function span(lines: Line[], picked: number[]) {
  const found = lines.filter((l) => picked.includes(l.id));
  return found.length ? { startLine: found[0].id, endLine: found[found.length - 1].id } : undefined;
}

/** The moment that stands for a take: the chosen one, its first mark that shows, or its start. */
export function pictureTime(lines: Line[], take: Take) {
  const shown = covers(lines, take);
  const mark = take.marks?.find((m) => shown.includes(m.line));
  return take.thumbnail_time ?? mark?.source_time ?? 0;
}

/** Every take in order, numbered within its setup. */
export const takesOf = (doc: Doc) =>
  doc.slates.flatMap((slate) =>
    slate.takes.map((take, index) => ({ slate, take, number: index + 1 }))
  );

/** Where a moment of a file is heard in the edit, in ticks. Undefined when it is not in it. */
export function inEdit(
  segments: Pick<Segment, 'item' | 'start' | 'sourceIn' | 'sourceOut' | 'speed' | 'reverse'>[],
  item: number,
  time: number
) {
  const found = segments.find(
    (s) => s.item === item && !s.reverse && s.speed > 0 && time >= s.sourceIn && time < s.sourceOut
  );
  return found && Math.round(found.start + (time - found.sourceIn) / found.speed);
}

/** What a take's box says: the Take logged on the clip, else its place in the setup. */
export function takeLabel(logged: string | undefined, place: number) {
  const full = logged?.trim() || String(place);
  return { full, short: [...full].slice(0, 2).join('') };
}

/**
 * The colours of single lines after giving `picked` a colour, or back the take's own colour
 * when `colour` is undefined. The engine replaces the whole list.
 */
export function recolour(
  now: LineColour[] | undefined,
  picked: number[],
  colour: string | undefined
): LineColour[] {
  const kept = (now ?? []).filter((c) => !picked.includes(c.line));
  return colour === undefined
    ? kept
    : [...kept, ...picked.map((line) => ({ line, color: colour }))];
}
export const lineColour = (take: Take, line: number) =>
  take.line_colors?.find((c) => c.line === line)?.color ?? take.color;

/** Offscreen after the button: off when every picked line is already offscreen. */
export function toggled(offscreen: number[] | undefined, picked: number[]) {
  const now = offscreen ?? [];
  return picked.every((p) => now.includes(p))
    ? now.filter((o) => !picked.includes(o))
    : [...new Set([...now, ...picked])];
}

/** The engine counts characters; the page counts the two halves of an emoji apart. */
export const characters = (text: string, position: number) => [...text.slice(0, position)].length;
/** The place in the page's own count of the engine's `at`th character. */
export const position = (text: string, at: number) => [...text].slice(0, at).join('').length;

/** A frame or more either way, kept inside the file. Times are ticks. */
export function stepped(time: number, frames: number, frame: number, duration: number) {
  return Math.min(Math.max(0, time + frames * frame), Math.max(0, duration - frame));
}
/** A held key goes faster the longer it is held. */
export const shuttle = (repeats: number) => (repeats < 8 ? 1 : repeats < 24 ? 5 : 25);
/** "25 fps" as the engine writes it, else thirty. */
export function frameRate(text: string | undefined) {
  const rate = parseFloat(text ?? '');
  return Number.isFinite(rate) && rate > 0 ? rate : 30;
}

export type Pass = { take: number; source: number; recording: boolean };
/**
 * Play and Record. The same button again stops, the other one changes how the run is used,
 * and another take starts afresh.
 */
export function nextPass(
  now: Pass | undefined,
  take: Pick<Take, 'id' | 'source'>,
  recording: boolean
): { pass?: Pass; command: 'start' | 'stop' | 'keep' } {
  if (now?.take === take.id)
    return now.recording === recording
      ? { command: 'stop' }
      : { pass: { ...now, recording }, command: 'keep' };
  return { pass: { take: take.id, source: take.source, recording }, command: 'start' };
}

/** A clip dragged from the project. Undefined for anything else. */
export function draggedItem(data: string) {
  try {
    const item = (JSON.parse(data) as { item?: unknown } | null)?.item;
    return typeof item === 'number' && item > 0 ? item : undefined;
  } catch {
    return undefined;
  }
}
