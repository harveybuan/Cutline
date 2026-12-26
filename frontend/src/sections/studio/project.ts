import type { Clip, Asset, Project } from './types';

export function blank(): Project {
  return {
    Id: crypto.randomUUID(),
    Name: 'Untitled project',
    Width: 1920,
    Height: 1080,
    Assets: [],
    Clips: [],
    In: 0,
    Out: 0,
  };
}
export const duration = (p: Project) => Math.max(0, ...p.Clips.map((c) => c.Start + c.Duration));
export const timecode = (n: number) => {
  const ms = Math.round(n * 1000);
  const two = (x: number) => String(Math.floor(x)).padStart(2, '0');
  return (
    [two(ms / 3600000), two((ms / 60000) % 60), two((ms / 1000) % 60)].join(':') +
    (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '')
  );
};
export function parseTime(value: string) {
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(value.trim())) return NaN;
  return value
    .trim()
    .split(':')
    .reduce((n, v, i) => (i && +v >= 60 ? NaN : n * 60 + Number(v)), 0);
}
function clipOf(a: Asset, start: number, from: number, to: number): Clip {
  if (!Number.isFinite(from + to) || from < 0 || from >= to || to > a.Duration + 0.001)
    throw Error('Choose a range inside the original file.');
  return {
    Id: crypto.randomUUID(),
    AssetId: a.Id,
    Start: start,
    Offset: from,
    Duration: to - from,
    Track: a.Width ? 1 : 0,
    Volume: 1,
    FadeIn: 0,
    FadeOut: 0,
    X: 0.5,
    Y: 0.5,
    Scale: 1,
    Text: '',
    Color: '#ffffff',
    FontSize: 64,
  };
}
/** Put a range of a YouTube video on the timeline. It previews there until its original is linked. */
export function addYouTube(
  p: Project,
  video: { Id: string; Title: string; Duration: number },
  a: number,
  b: number
): Project {
  const known = p.Assets.find((item) => item.YouTube === video.Id);
  const asset: Asset = known ?? {
    Id: crypto.randomUUID(),
    Name: video.Title || 'YouTube video',
    Duration: video.Duration,
    Width: 1920,
    Height: 1080,
    HasAudio: true,
    Peaks: [],
    YouTube: video.Id,
    Shift: 0,
  };
  const shift = asset.Shift ?? 0;
  const from = Math.max(0, Math.min(a, b) + shift);
  const to = Math.min(asset.Duration, Math.max(a, b) + shift);
  const next = appendAsset(p, asset, from, to);
  return !p.Assets.length && p.Name === 'Untitled project' ? { ...next, Name: asset.Name } : next;
}
/** Swap a YouTube preview for the user's own file. Every clip keeps showing the same moment. */
export function linkOriginal(p: Project, file: Asset, shift: number): Project {
  const old = p.Assets.find((a) => a.Id === file.Id);
  const delta = shift - (old?.Shift ?? 0);
  return {
    ...p,
    Assets: p.Assets.map((a) =>
      a.Id === file.Id
        ? { ...file, Name: a.Name, YouTube: a.YouTube, Shift: shift, Linked: true }
        : a
    ),
    Clips: p.Clips.map((c) => {
      if (c.AssetId !== file.Id) return c;
      const Offset = Math.max(0, Math.min(c.Offset + delta, file.Duration - 0.05));
      const Duration = Math.min(c.Duration, file.Duration - Offset);
      const FadeIn = Math.min(c.FadeIn, Duration);
      return { ...c, Offset, Duration, FadeIn, FadeOut: Math.min(c.FadeOut, Duration - FadeIn) };
    }),
  };
}
/** YouTube clips whose original is still needed before this edit can be exported. */
export const needOriginals = (p: Project, paths: Record<string, string>) =>
  p.Assets.filter((a) => a.YouTube && !paths[a.Id] && p.Clips.some((c) => c.AssetId === a.Id));
/** Pictures have no length, so they start with a useful one. */
export const STILL_LENGTH = 5;
export const lengthOf = (a: Asset) => (a.Still ? STILL_LENGTH : a.Duration);
export function appendAsset(p: Project, a: Asset, from = 0, to = lengthOf(a)): Project {
  const name =
    p.Assets.length === 0 && p.Name === 'Untitled project'
      ? a.Name.replace(/\.[^.]+$/, '')
      : p.Name;
  return {
    ...p,
    Name: name,
    Assets: p.Assets.some((item) => item.Id === a.Id) ? p.Assets : [...p.Assets, a],
    Clips: [...p.Clips, clipOf(a, duration(p), from, to)],
  };
}
/** Sliders and color wells keep focus after a change but hold no text to undo. */
export function editsText(el: Partial<HTMLInputElement> | null) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !['range', 'color', 'checkbox', 'radio'].includes(el.type ?? '');
}
export function prepareRender(p: Project, mode: string): Project {
  if (mode === 'selection') return structuredClone(p);
  if (mode === 'timeline') return { ...structuredClone(p), In: 0, Out: 0 };
  const a = p.Assets.find((x) => x.Id === mode);
  if (!a) throw Error('Source media unavailable');
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const scale = Math.min(1, 4096 / Math.max(a.Width, a.Height, 1));
  return {
    ...p,
    In: 0,
    Out: 0,
    Assets: [a],
    Clips: [clipOf(a, 0, 0, lengthOf(a))],
    Width: a.Width ? even(a.Width * scale) : p.Width,
    Height: a.Height ? even(a.Height * scale) : p.Height,
  };
}
