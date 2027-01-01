/** Find what the page can show of an original: the file itself, the copy there is, or a new one.
 * `make` first tries the same picture under a name macOS knows, and `again` encodes it. */
export async function viewOf(
  path: string,
  kept: string | undefined,
  can: (path: string) => Promise<boolean>,
  make: (again: boolean) => Promise<string>
) {
  if (await can(kept ?? path)) return kept ?? path;
  if (!kept) {
    const first = await make(false);
    if (await can(first)) return first;
  }
  const last = await make(true);
  if (await can(last)) return last;
  throw Error('This Mac cannot show a preview of this file. It can still be exported.');
}
