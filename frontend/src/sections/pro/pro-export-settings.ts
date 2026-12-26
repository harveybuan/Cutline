// Which settings there are, which of them apply, and what is sent to the engine. Nothing here calls
// the engine or draws, so Node can test it.
import type { Settings, Ctx, Edits, Group, Field, Preset, Size } from './pro-export-context';

import { OTHER_FIELDS } from './pro-export-sound-fields';
import { PICTURE_FIELDS } from './pro-export-picture-fields';
import { same, write, context, hasPicture } from './pro-export-context';

export * from './pro-export-context';
export { SIZES } from './pro-export-picture-fields';

export const FIELDS: Field[] = [...PICTURE_FIELDS, ...OTHER_FIELDS];

export const visible = (c: Ctx, group: Group) =>
  FIELDS.filter((f) => f.group === group && f.show(c));

/** What a number box holds as the setting. Undefined for what is not allowed. */
export function parseNumber(field: Field, text: string): number | undefined {
  const { min, max, scale = 1, whole } = field.number!;
  const value = Number(text.trim());
  if (!text.trim() || !Number.isFinite(value) || value < min || value > max) return undefined;
  if (whole && !Number.isInteger(value)) return undefined;
  return scale === 1 ? value : Math.round(value * scale);
}

/** Changes to settings that apply now. One left behind by another format is not sent. */
export function applying(c: Ctx, edits: Edits): Edits {
  return Object.fromEntries(
    Object.entries(edits).filter(([path, value]) => {
      if (path === 'format') return true;
      return FIELDS.some(
        (f) =>
          f.path === path && f.show(c) && (!f.choices || f.choices(c).some(([v]) => same(v, value)))
      );
    })
  );
}

export type Range = {
  mode: 'entire' | 'inOut' | 'workArea' | 'custom';
  start: number;
  end: number;
};

export function rangeProblem(range: Range): string | undefined {
  if (range.mode === 'custom' && !(range.end > range.start && range.start >= 0))
    return 'The out mark must be after the in mark.';
  return undefined;
}

/** The input of an export: the preset's name, and only what differs from it. */
export function params(preset: Preset, edits: Edits, sequence: Size, range: Range) {
  const c = context(preset, edits, sequence);
  const settings: Settings = {};
  for (const [path, value] of Object.entries(applying(c, edits)))
    if (path !== 'format') write(settings, path, value);
  // The engine's own default is off.
  if (preset.builtin && hasPicture(c) && c.settings.burnCaptions === true)
    settings.burnCaptions = true;
  return {
    preset: preset.name,
    ...(edits.format ? { format: edits.format as string } : {}),
    ...(Object.keys(settings).length ? { settings } : {}),
    range: range.mode,
    ...(range.mode === 'custom' ? { startSeconds: range.start, endSeconds: range.end } : {}),
  };
}

/** Presets that match every word, favourites first, then video site ones, then the engine's order. */
export function searchPresets<T extends Preset>(list: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (p: T) => (p.favorite ? 0 : /youtube/i.test(p.name) ? 1 : 2);
  return list
    .filter((p) => {
      const text = `${p.name} ${p.category} ${p.description} ${p.format}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => rank(a) - rank(b));
}
export const group = (p: Preset) => (p.favorite ? 'Favourites' : p.category);
