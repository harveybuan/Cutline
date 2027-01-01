/** Whether the original only looks right once it is converted. */
export const converts = (asset: { Profile?: string }) => /^dlog(m:|$)/.test(asset.Profile ?? '');
/** Find what the page can show of an original: the file itself, the copy there is, or a new one.
 * Without `path` the original itself does not look as it should, so only a copy will do.
 * `make` first tries the same picture under a name macOS knows, and `again` encodes it. */
export async function viewOf(
  path: string | undefined,
  kept: string | undefined,
  can: (path: string) => Promise<boolean>,
  make: (again: boolean) => Promise<string>
) {
  const now = kept ?? path;
  if (now && (await can(now))) return now;
  if (!kept) {
    const first = await make(false);
    if (await can(first)) return first;
  }
  const last = await make(true);
  if (await can(last)) return last;
  throw Error('This Mac cannot show a preview of this file. It can still be exported.');
}
