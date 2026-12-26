// Older versions of the full edit, as the engine names their files:
// <project>-2026-12-26_04-27-59-<unix time>.fcproj, with -collision-1 when two share a second.
export type Version = { path: string; time: number };

export const versionOf = (path: string): Version | undefined => {
  const found = /-(\d{9,11})(?:-collision-\d+)?\.fcproj$/.exec(path);
  return found ? { path, time: Number(found[1]) } : undefined;
};
/** Newest first. Files that are not versions are left out. */
export const versionsOf = (paths: string[]) =>
  paths
    .map(versionOf)
    .filter((v): v is Version => !!v)
    .sort((a, b) => b.time - a.time || b.path.localeCompare(a.path));

/** Whether another version is wanted now. Times in seconds. */
export const versionDue = (newest: number | undefined, minutes: number, now: number) =>
  newest === undefined || now - newest >= Math.max(1, minutes) * 60 || newest > now;

/** The name of a version made by hand, which the list reads like the engine's own. */
export function versionName(project: string, date: Date) {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-');
  return `${project}-${day}_${time}-${Math.floor(date.getTime() / 1000)}.fcproj`;
}
export const nameOfFile = (path: string) =>
  path
    .split('/')
    .at(-1)!
    .replace(/\.fcproj$/, '');
