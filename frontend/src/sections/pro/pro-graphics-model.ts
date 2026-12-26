// What the title panels work out for themselves. No React and no engine calls, so Node can test it.
import type { ClipDetail, Value as Held } from './engine-types';

export type Run = { start: number; end: number } & Record<string, unknown>;
export type Layer = {
  layer: number;
  uid: number;
  kind: string;
  name: string;
  effectIndex: number;
  enabled: boolean;
  text: string | null;
  textType: 'point' | 'paragraph' | null;
  box: [number, number] | null;
  overflow: boolean | null;
  styles: Run[];
  pin:
    | ({ to: 'frame' | { layer: number } } & Record<'left' | 'top' | 'right' | 'bottom', boolean>)
    | null;
};
export type Roll = {
  mode: string;
  startOffScreen: boolean;
  endOffScreen: boolean;
  preroll: number;
  easeIn: number;
  easeOut: number;
  postroll: number;
};
export type Graphic = {
  clip: number;
  duration: number;
  graphic: { intro: number; outro: number; roll: Roll | null } | null;
  layers: Layer[];
};
export type Step = { command: string; input: Record<string, unknown> };

export const number = (v?: Held) =>
  v && 'Float' in v ? v.Float : v && 'Choice' in v ? v.Choice : undefined;
export const text = (v?: Held) => (v && 'Text' in v ? v.Text : undefined);
export const bool = (v?: Held) => (v && 'Bool' in v ? v.Bool : false);
export const hexOf = (color: number[]) =>
  '#' +
  color
    .slice(0, 3)
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, c)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('');
export const hex = (v?: Held) => (v && 'Color' in v ? hexOf(v.Color) : '#ffffff');
export const point = (v?: Held): [number, number] => {
  if (!v || !('Vec2' in v)) return [0, 0];
  return Array.isArray(v.Vec2) ? v.Vec2 : [v.Vec2.x, v.Vec2.y];
};
/** A typed number, or undefined when the box does not hold one. */
export function typed(value: string, min = -Infinity, max = Infinity) {
  const n = value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
}

/**
 * The selected layers after a click, the last clicked first because the picture shows that one.
 * Shift adds or removes, Command removes, and one layer always stays.
 */
export function clickLayers(
  selected: number[],
  layer: number,
  keys: { shift?: boolean; meta?: boolean }
) {
  const has = selected.includes(layer);
  const without = selected.filter((l) => l !== layer);
  if (keys.meta || (keys.shift && has)) return has && without.length ? without : selected;
  return keys.shift ? [layer, ...selected] : [layer];
}

/**
 * Where a layer goes when it is dropped on another in the list, which shows the front first. The
 * engine counts from the back, so the place of the other one is the answer.
 */
export function dropPlace(moved: number, onto: number, count: number) {
  const inside = (n: number) => Number.isInteger(n) && n >= 0 && n < count;
  return inside(moved) && inside(onto) && moved !== onto ? onto : undefined;
}

/** A character position of a text box, counted in characters as the engine does. */
export const characters = (value: string, index: number) => [...value.slice(0, index)].length;

/** The part of a text that is selected, or undefined when nothing is. */
export function chosenPart(value: string, start: number, end: number) {
  const from = characters(value, Math.min(start, end));
  const to = characters(value, Math.max(start, end));
  return to > from ? { start: from, end: to } : undefined;
}

/** The style at the first chosen character. */
export const runAt = (styles: Run[], at: number) => styles.find((r) => r.start <= at && at < r.end);

/** A held value as `graphics.set` takes it. */
export function plainValue(v: Held): unknown {
  if ('Vec2' in v) return point(v);
  if ('Color' in v) return v.Color;
  return Object.values(v)[0];
}

const SHAPES = ['rectangle', 'ellipse', 'polygon', 'path'];
const STYLE_NAMES: Record<string, string> = {
  fill: 'color',
  fauxBold: 'bold',
  fauxItalic: 'italic',
};
const STYLE_CHOICES: Record<string, string[]> = {
  caps: ['normal', 'all caps', 'small caps'],
  strokeType: ['outer', 'center', 'inner'],
  stroke2Type: ['outer', 'center', 'inner'],
};

/** A run as `graphics.list` reports it, as the style `graphics.setCharStyle` takes. */
export function styleOfRun({ start, end, ...run }: Run) {
  const style = Object.fromEntries(
    Object.entries(run)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => [STYLE_NAMES[k] ?? k, STYLE_CHOICES[k]?.[v as number] ?? v])
  );
  return { start, end, style };
}

/**
 * The commands that make a second copy of a layer just in front of it: a new layer of the same
 * kind, then its values, character styles and keyframes. The engine has no command for this.
 * Keyframes come out linear; masks and the pin to another layer are not copied.
 */
export function duplicateSteps(
  clip: ClipDetail['clip'],
  layer: Layer,
  now: Record<string, Held>
): Step[] {
  const isText = layer.kind === 'text';
  const at = clip.id;
  const shape = SHAPES[number(now.shape) ?? 0];
  const props = Object.fromEntries(
    Object.entries(now)
      .filter(([k]) => k !== 'name')
      .map(([k, v]) => [k, plainValue(v)])
  );
  const make: Step = isText
    ? {
        command: 'graphics.newText',
        input: { clip: at, text: text(now.text) ?? layer.text ?? '', vertical: bool(now.vertical) },
      }
    : {
        command: 'graphics.newShape',
        input: { clip: at, shape, ...(shape === 'path' && { points: props.points }) },
      };
  const params = clip.effects[layer.effectIndex]?.params ?? {};
  const keyed = Object.entries(params).flatMap(([name, param]) =>
    (param.keyframes ?? []).map((key) => ({
      command: 'graphics.set',
      input: {
        clip: at,
        props: { [name]: plainValue(key.value) },
        time: Math.round(clip.start + (key.time - clip.source_in) / (clip.speed || 1)),
        keyframe: true,
      },
    }))
  );
  return [
    make,
    {
      command: 'graphics.set',
      input: { clip: at, props: { ...props, name: `${layer.name} copy` } },
    },
    ...layer.styles.map((run) => ({
      command: 'graphics.setCharStyle',
      input: { clip: at, ...styleOfRun(run) },
    })),
    ...keyed,
    { command: 'graphics.arrangeLayer', input: { clip: at, to: layer.layer + 1 } },
  ];
}

/** Deleting from the front, so the numbers of the others stay true. */
export const deleteSteps = (clip: number, layers: number[]): Step[] =>
  [...layers]
    .sort((a, b) => b - a)
    .map((layer) => ({ command: 'graphics.deleteLayer', input: { clip, layer } }));

type Clip = { clip: number; effects: { effect: string }[] };
/**
 * The selected graphic clips that have the same kind of layer in the same place, so that one
 * change can go to all of them. Empty when only the shown clip would change.
 */
export function sameLayer(clips: Clip[], selection: number[], shown: number, layer: number) {
  const kindOf = (clip?: Clip) =>
    clip?.effects.filter((e) => e.effect.startsWith('graphic_'))[layer]?.effect;
  const kind = kindOf(clips.find((c) => c.clip === shown));
  if (!kind || !selection.includes(shown)) return [];
  const found = clips.filter((c) => selection.includes(c.clip) && kindOf(c) === kind);
  return found.length > 1 ? found.map((c) => c.clip) : [];
}

export type Template = {
  id: string;
  name: string;
  category: string;
  description: string;
  tags: string[];
  source: 'builtin' | 'user';
  canvas: [number, number];
};
export const folders = (list: Template[]) => [...new Set(list.map((t) => t.category))].sort();
/** The templates of one folder, or of all, that hold every searched word. */
export function findTemplates(list: Template[], folder: string, search: string) {
  const parts = search.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((t) => {
    const all = [t.name, t.category, t.description, ...t.tags].join(' ').toLowerCase();
    return (!folder || t.category === folder) && parts.every((p) => all.includes(p));
  });
}

export type Exposed = { layer: number; param: string; label: string; name: string };
const EXPOSED: [string, string, string[]][] = [
  ['text', 'Words', ['text']],
  ['font', 'Font', ['text']],
  ['size', 'Text size', ['text']],
  ['fill_color', 'Colour', []],
  ['position', 'Place', []],
  ['enabled', 'Shown', []],
];
/** What of a title can be left open to change in a template made from it. */
export const exposable = (layers: Layer[]): Exposed[] =>
  layers.flatMap((l) =>
    EXPOSED.filter(([, , kinds]) => !kinds.length || kinds.includes(l.kind)).map(
      ([param, label]) => ({
        layer: l.layer,
        param,
        label: `${l.name || l.kind}: ${label.toLowerCase()}`,
        name: `${l.name || l.kind} ${label.toLowerCase()}`,
      })
    )
  );
