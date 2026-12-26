// What an export setting is, and what the present choices make of it. No engine calls and no
// drawing, so Node can test it.

/** The engine's ExportSettings, as `export.presets.get` gives them. */
export type Settings = { [key: string]: unknown };
/** What the user changed, by dotted path such as `audio.channels`. Only these are sent. */
export type Edits = Record<string, unknown>;
export type Preset = {
  name: string;
  category: string;
  description: string;
  format: string;
  extension: string;
  builtin: boolean;
  favorite: boolean;
  settings?: Settings;
};
/** The open sequence, as far as the settings care. */
export type Size = { width: number; height: number };
export type Group = 'main' | 'video' | 'sound' | 'captions' | 'effects' | 'details';
export type Choice = [unknown, string];
export type Ctx = { format: string; settings: Settings; sequence: Size };
export type Field = {
  path: string;
  group: Group;
  label: string;
  /** A few words for people who do not know the term. */
  help?: string;
  kind: 'choice' | 'number' | 'switch' | 'text' | 'image';
  choices?: (ctx: Ctx) => Choice[];
  /** Numbers: what the box shows is the setting divided by `scale`. */
  number?: { min: number; max: number; scale?: number; whole?: boolean };
  show: (ctx: Ctx) => boolean;
};

export const read = (object: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((at, key) => (at as Settings | undefined)?.[key], object);

export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function write(object: Settings, path: string, value: unknown) {
  const keys = path.split('.');
  const last = keys.pop()!;
  let at = object;
  for (const key of keys) at = (at[key] ??= {}) as Settings;
  at[last] = value;
}

/** Where a preset starts in this app. With a built-in one, captions are burnt in unless the user
 * says otherwise, as the preview shows them. A preset of the user's own is taken as it was saved. */
export const base = (preset: Preset): Settings =>
  preset.builtin ? { ...preset.settings, burnCaptions: true } : (preset.settings ?? {});

/** The preset with the user's changes. */
export function effective(preset: Preset, edits: Edits): Settings {
  const all = JSON.parse(JSON.stringify(base(preset))) as Settings;
  for (const [path, value] of Object.entries(edits)) if (path !== 'format') write(all, path, value);
  return all;
}
/** A change that brings a setting back to where it starts is no change. */
export function change(preset: Preset, edits: Edits, path: string, value: unknown): Edits {
  const start = base(preset);
  const next = { ...edits };
  if (value === undefined || same(value, read(start, path))) delete next[path];
  else next[path] = value;
  // A preset without a loudness target holds the television one. Video sites play at -14.
  const loud = 'effects.loudness.enabled';
  if (path === loud && value === true && read(start, loud) !== true)
    next['effects.loudness.target_lufs'] ??= -14;
  return next;
}
export const context = (preset: Preset, edits: Edits, sequence: Size): Ctx => ({
  format: (edits.format as string) || preset.format,
  settings: effective(preset, edits),
  sequence,
});

export const AUDIO_ONLY = ['wav', 'aiff', 'aac', 'mp3', 'flac'];
const STILLS = ['png', 'tiff', 'bmp', 'jpg', 'tga', 'dpx', 'exr'];
export const hasPicture = (c: Ctx) => !AUDIO_ONLY.includes(c.format);
export const hasSound = (c: Ctx) => !STILLS.includes(c.format) && c.format !== 'gif';
export const soundOn = (c: Ctx) =>
  hasSound(c) && (AUDIO_ONLY.includes(c.format) || c.settings.includeAudio !== false);
export const mp4Video = (format: string) => ['h264', 'hevc', 'av1'].includes(format);
export const MKV = ['h264', 'hevc', 'av1', 'prores', 'mjpeg'];

/** The container really used. A choice the format cannot take reads as what is used instead. */
export function container(c: Ctx): 'mp4' | 'mov' | 'mkv' {
  const chosen = c.settings.multiplexer;
  if (chosen === 'mkv') return MKV.includes(c.format) ? 'mkv' : 'mov';
  if (c.format === 'av1') return 'mp4';
  return chosen !== 'mov' && mp4Video(c.format) ? 'mp4' : 'mov';
}
/** The encoder of the picture: MXF files name theirs apart. */
export function encoder(c: Ctx) {
  if (!c.format.startsWith('mxf')) return c.format;
  const codec = c.settings.mxfVideoCodec;
  return codec === 'proRes' ? 'prores' : codec === 'h264' ? 'h264' : 'dnxhr';
}
/** The sound codec really used. */
export function codec(c: Ctx): string {
  const chosen = (read(c.settings, 'audio.codec') as string) || 'auto';
  if (container(c) === 'mkv') return chosen === 'auto' ? 'aac' : chosen;
  if (c.format === 'flac') return 'flac';
  if (['wav', 'aiff'].includes(c.format) || c.format.startsWith('mxf')) return 'pcm';
  if (c.format === 'aac' || c.format === 'mp3') return c.format;
  if (chosen === 'flac') return 'flac';
  if (mp4Video(c.format) && (container(c) === 'mp4' || chosen === 'auto' || chosen === 'mp3'))
    return 'aac';
  return chosen === 'auto' || chosen === 'mp3' ? 'pcm' : chosen;
}
export const picks =
  (...list: Choice[]) =>
  () =>
    list;
export const named = (values: unknown[], label: (value: unknown) => string): Choice[] =>
  values.map((value) => [value, label(value)]);
export const video = (c: Ctx) => hasPicture(c);
