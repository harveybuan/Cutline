// What the picture of a clip can be made into, and what to tell about it.
export type Kind = 'logo' | 'picture' | 'ink';
export type Wishes = { kind: Kind; colors: number; detail: number; alone: boolean };
export type Traced = {
  svg: string;
  width: number;
  height: number;
  shapes: number;
  layers: number;
  /** Small shapes there is no room for in the edit. A file has them all. */
  dropped: number;
  colors: string[];
  /** The clip gives its place to the shapes. Otherwise they go above it. */
  still: boolean;
};
export const KINDS: [Kind, string, string][] = [
  ['logo', 'Logo', 'Few flat colours and clean lines'],
  ['picture', 'Picture', 'A photo as areas of colour, like a poster'],
  ['ink', 'One colour', 'Only what is dark, such as a drawing or writing'],
];
export const startWishes: Wishes = { kind: 'logo', colors: 0, detail: 50, alone: false };

/** What the engine is asked for. No number of colours means as many as there are. */
export const requestOf = ({ kind, colors, detail, alone }: Wishes) => ({
  kind,
  detail,
  alone: kind !== 'ink' && alone,
  ...(kind !== 'ink' && colors >= 2 && { colors }),
});
/** How many numbers of colours are offered. A logo has few. */
export const colorsFor = (kind: Kind) =>
  kind === 'logo' ? [0, 2, 3, 4, 6, 9] : [4, 8, 12, 20, 32];
export const withKind = (wishes: Wishes, kind: Kind): Wishes => ({
  ...wishes,
  kind,
  colors: kind === 'picture' ? 12 : 0,
});
export function toldOf({ shapes, layers, dropped, colors, still }: Traced) {
  const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
  const what = `${many(shapes, 'shape', 'shapes')} in ${many(colors.length, 'colour', 'colours')}`;
  const where = still
    ? 'They take the place of the clip, which you can bring back.'
    : 'They go above the clip, for up to five seconds from the playhead.';
  const less = dropped
    ? `In the edit the ${dropped} smallest are left out; a file has them all.`
    : layers < shapes
      ? `In the edit they are ${layers} layers, as some share one.`
      : '';
  return [`${what}.`, where, less].filter(Boolean).join(' ');
}
export const previewOf = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
