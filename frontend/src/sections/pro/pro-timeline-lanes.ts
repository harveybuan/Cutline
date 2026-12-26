// The automation lanes a track offers, what each is called, how far it goes and where a value
// sits on it. No React and no engine calls, so Node can test it.
import type { EffectInfo } from './engine-types';

export type Automated = {
  volumeDb: number;
  pan: number;
  muted: boolean;
  inserts: { slot: number; effect: string; params: Record<string, unknown> }[];
  sends: { send: number; levelDb: number }[];
  lanes: Record<string, [number, number][]>;
};
export type Range = {
  min: number;
  max: number;
  /** Stays at a keyframe's value until the next one, as Mute does. */
  hold?: boolean;
  /** A level, drawn on the scale of a fader. */
  fader?: boolean;
};

export const FADER: Range = { min: -96, max: 15, fader: true };
/** Decibels and how far up they sit. Most of the room is near 0 dB. */
const TAPER: [number, number][] = [
  [-96, 0],
  [-60, 0.05],
  [-40, 0.14],
  [-30, 0.24],
  [-20, 0.38],
  [-12, 0.52],
  [-6, 0.64],
  [0, 0.76],
  [6, 0.88],
  [15, 1],
];
/** Read the taper from one column to the other. */
function along(value: number, from: 0 | 1) {
  const to = from === 0 ? 1 : 0;
  let n = 1;
  while (n < TAPER.length - 1 && value > TAPER[n][from]) n++;
  const [a, b] = [TAPER[n - 1], TAPER[n]];
  const part = Math.min(1, Math.max(0, (value - a[from]) / (b[from] - a[from])));
  return a[to] + (b[to] - a[to]) * part;
}

const sendOf = (lane: string) => /^send\.(\d+)\.level$/.exec(lane)?.[1];
const insertOf = (lane: string) => /^fx\.(\d+)\.(.+)$/.exec(lane);

/** The animatable numbers of the effect in an insert slot. */
function numbers(strip: Automated, slot: number, effects: EffectInfo[]) {
  const insert = strip.inserts.find((i) => i.slot === slot);
  const info = effects.find((e) => e.id === insert?.effect);
  return {
    insert,
    info,
    params: info?.paramInfo.filter((p) => p.type === 'float' && p.animatable) ?? [],
  };
}

/** Every lane of a strip as [lane, name]: its own controls, its sends and its effects. */
export function laneOptions(strip: Automated | undefined, effects: EffectInfo[]) {
  const options: [string, string][] = [
    ['volume', 'Volume'],
    ['pan', 'Panner'],
    ['mute', 'Mute'],
  ];
  if (!strip) return options;
  for (const { send } of strip.sends)
    options.push([`send.${send}.level`, `Send ${send + 1} Level`]);
  for (const { slot } of strip.inserts) {
    const { info, params } = numbers(strip, slot, effects);
    for (const p of params) options.push([`fx.${slot}.${p.id}`, `${info!.name}: ${p.label}`]);
  }
  // Keyframes of anything else still have to be seen.
  for (const lane of Object.keys(strip.lanes))
    if (!options.some(([id]) => id === lane)) options.push([lane, lane]);
  return options;
}

export function laneRange(
  lane: string,
  strip: Automated | undefined,
  effects: EffectInfo[]
): Range {
  if (lane === 'volume' || sendOf(lane)) return FADER;
  if (lane === 'pan') return { min: -100, max: 100 };
  if (lane === 'mute') return { min: 0, max: 1, hold: true };
  const found = insertOf(lane);
  if (found && strip) {
    const p = numbers(strip, Number(found[1]), effects).params.find((i) => i.id === found[2]);
    const min = p?.softMin ?? p?.min;
    const max = p?.softMax ?? p?.max;
    if (min !== undefined && max !== undefined && max > min) return { min, max };
  }
  const values = strip?.lanes[lane]?.map((point) => point[1]) ?? [];
  return { min: Math.min(0, ...values), max: Math.max(1, ...values) };
}

/** Where a lane without keyframes sits: the setting of that control now. */
export function stillValue(lane: string, strip: Automated, effects: EffectInfo[]) {
  if (lane === 'volume') return strip.volumeDb;
  if (lane === 'pan') return strip.pan;
  if (lane === 'mute') return Number(strip.muted);
  const send = sendOf(lane);
  if (send) return strip.sends.find((s) => s.send === Number(send))?.levelDb ?? 0;
  const found = insertOf(lane);
  if (!found) return 0;
  const { insert, params } = numbers(strip, Number(found[1]), effects);
  const raw = insert?.params[found[2]];
  if (typeof raw === 'number') return raw;
  const first = params.find((p) => p.id === found[2])?.default;
  return first && 'Float' in first ? first.Float : 0;
}

/** 0 at the bottom of the lane, 1 at its top. */
export const positionOf = (value: number, { min, max, fader }: Range) =>
  fader ? along(value, 0) : Math.min(1, Math.max(0, (value - min) / (max - min || 1)));
export const laneY = (value: number, range: Range, height: number, pad = 3) =>
  pad + (1 - positionOf(value, range)) * (height - pad * 2);
/** Rounded to about a thousandth of the range, so small ranges keep their fine steps. */
function rounded(value: number, { min, max, hold }: Range) {
  if (hold) return Math.round(value);
  const places = Math.max(1, Math.ceil(3 - Math.log10(max - min || 1)));
  return Number(value.toFixed(places));
}
export function laneValue(y: number, range: Range, height: number, pad = 3) {
  const part = Math.min(1, Math.max(0, 1 - (y - pad) / Math.max(1, height - pad * 2)));
  if (range.fader) {
    const level = along(part, 1);
    // The bottom of a fader is silence.
    return level <= range.min + 0.5 ? range.min : rounded(level, range);
  }
  return rounded(range.min + part * (range.max - range.min), range);
}
/** One press of an arrow. */
export function nudged(value: number, direction: 1 | -1, range: Range) {
  const step = range.hold || range.fader ? 1 : (range.max - range.min) / 100;
  return rounded(Math.min(range.max, Math.max(range.min, value + step * direction)), range);
}

/**
 * The line of a lane as [time, value] from `from` to `to`, through keyframes sorted by time.
 * Levels change evenly in decibels, so on the fader's scale they are followed in small steps.
 */
export function laneLine(
  points: { time: number; value: number }[],
  still: number,
  range: Range,
  from: number,
  to: number
): [number, number][] {
  if (!points.length)
    return [
      [from, still],
      [to, still],
    ];
  const line: [number, number][] = [
    [Math.min(from, points[0].time), points[0].value],
    [points[0].time, points[0].value],
  ];
  for (let n = 1; n < points.length; n++) {
    const a = points[n - 1];
    const b = points[n];
    if (range.hold) line.push([b.time, a.value]);
    else if (range.fader && a.value !== b.value)
      for (let part = 1; part < 16; part++)
        line.push([
          a.time + ((b.time - a.time) * part) / 16,
          a.value + ((b.value - a.value) * part) / 16,
        ]);
    line.push([b.time, b.value]);
  }
  const last = points[points.length - 1];
  line.push([Math.max(to, last.time), last.value]);
  return line;
}
