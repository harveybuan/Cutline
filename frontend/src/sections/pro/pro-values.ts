// Small sums for the full editor's controls: engine values to command inputs, keyframe places
// and labels. Nothing here holds or changes the edit.
import type { Value, Segment, Sequence, ParamInfo } from './engine-types';

/** An engine value in the shape a command accepts. */
export function input(value?: Value) {
  if (!value) return undefined;
  if ('Float' in value) return value.Float;
  if ('Vec2' in value) return point(value);
  if ('Color' in value) return hex(value.Color);
  if ('Bool' in value) return value.Bool;
  if ('Choice' in value) return value.Choice;
  if ('Text' in value) return value.Text;
  if ('Curve' in value) return value.Curve;
  return value.Path;
}
export const number = (value?: Value, other = 0) =>
  value && 'Float' in value && Number.isFinite(value.Float) ? value.Float : other;
/** A missing coordinate means the engine picks the middle by itself. */
export function point(value?: Value): [number | null, number | null] {
  if (!value || !('Vec2' in value)) return [null, null];
  const at = value.Vec2;
  return Array.isArray(at) ? [at[0], at[1]] : [at.x, at.y];
}
/** Engine colours are 0 to 1 in screen (sRGB) values, the same as a hex colour. */
export function hex(color: number[]) {
  const part = (n: number) =>
    Math.round(Math.min(1, Math.max(0, n)) * 255)
      .toString(16)
      .padStart(2, '0');
  const [r, g, b, a = 1] = color;
  return '#' + part(r) + part(g) + part(b) + (a < 0.999 ? part(a) : '');
}

/** A plain number or switch, as strips report their effects, in the engine's tagged shape. */
export function tagged(type: string, raw: unknown): Value | undefined {
  if (typeof raw === 'boolean') return type === 'bool' ? { Bool: raw } : undefined;
  if (typeof raw !== 'number') return undefined;
  if (type === 'bool') return { Bool: raw !== 0 };
  return type === 'choice' ? { Choice: raw } : { Float: raw };
}

type Timed = { time: number };
export const keyAt = <T extends Timed>(keys: T[] | undefined, time: number) =>
  keys?.find((key) => key.time === time);
export const previousKey = <T extends Timed>(keys: T[] | undefined, time: number) =>
  keys?.filter((key) => key.time < time).at(-1);
export const nextKey = <T extends Timed>(keys: T[] | undefined, time: number) =>
  keys?.find((key) => key.time > time);

type Span = { source_in: number; duration: number; speed: number; reverse?: boolean };
const covered = (clip: Span) => clip.duration * Math.abs(clip.speed) || 1;
/** Where a time inside the file sits on the clip, 0 at its start and 1 at its end. */
export function fraction(clip: Span, media: number) {
  const part = (media - clip.source_in) / covered(clip);
  return clip.reverse ? 1 - part : part;
}
/** The time inside the file at a place on the clip, on a whole frame when one is given. */
export function mediaAt(clip: Span, part: number, frame = 0) {
  const bounded = Math.min(1, Math.max(0, part));
  const offset = (clip.reverse ? 1 - bounded : bounded) * covered(clip);
  return Math.round(clip.source_in + (frame ? Math.round(offset / frame) * frame : offset));
}

/** A slider's ends. Some limits are far too wide to drag across, so those are drawn closer. */
export function range(
  info: Pick<ParamInfo, 'min' | 'max' | 'softMin' | 'softMax' | 'unit' | 'default'>,
  value: number
) {
  let min = info.softMin ?? info.min ?? 0;
  let max = info.softMax ?? info.max ?? 100;
  const usual = Math.abs(number(info.default));
  if (info.softMin === undefined && info.unit === 'dB') min = Math.max(min, -60);
  if (info.softMax === undefined && max - min > 1000 && max < 20000) {
    const reach = Math.max(usual * 4, 200);
    min = Math.max(min, -reach);
    max = Math.min(max, reach);
  }
  min = Math.min(min, value);
  max = Math.max(max, value);
  const step = max - min <= 10 ? 0.01 : max - min <= 50 ? 0.1 : 1;
  return { min, max, step };
}

export const db = (value: number) =>
  value <= -96 ? '−∞ dB' : (value > 0 ? '+' : '') + value.toFixed(1) + ' dB';
/** "autoBezier" as people would write it. */
export function words(name: string) {
  const spaced = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

type Job = (begin: boolean) => Promise<unknown>;
/**
 * Keeps at most one request running and drops the ones that were overtaken. A press (`begin`) that
 * starts before the last one has arrived waits behind it, so every press ends on its last value.
 */
export function latest() {
  let waiting: { job: Job; begin: boolean }[] = [];
  let running: Promise<void> | undefined;
  const drain = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift())
      // A refusal is already shown by run().
      await next.job(next.begin).catch(() => {});
    running = undefined;
  };
  return (job: Job, begin = false) => {
    const last = waiting.at(-1);
    // The mark of the press moves on to the value that overtakes its first one.
    if (last && !begin) last.job = job;
    else waiting = [...waiting, { job, begin }];
    running ??= drain();
    return running;
  };
}

export type Chosen = Segment & { video: boolean };
/** The selected clips and the picture or sound linked to them, pictures first. */
export function chosen(sequence?: Pick<Sequence, 'selection' | 'video' | 'audio'>): Chosen[] {
  if (!sequence) return [];
  const all = [
    ...sequence.video.flatMap((track) => track.items.map((item) => ({ ...item, video: true }))),
    ...sequence.audio.flatMap((track) => track.items.map((item) => ({ ...item, video: false }))),
  ];
  const picked = all.filter((item) => sequence.selection.includes(item.clip));
  const links = new Set(picked.map((item) => item.link).filter((link) => link !== null));
  return all.filter(
    (item) => picked.includes(item) || (item.link !== null && links.has(item.link))
  );
}
