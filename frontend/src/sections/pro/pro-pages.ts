// The windows that hold a panel of their own, beside the main one. No React, so anything can ask
// where a panel is on screen.
const pages = new Map<string, Window>();

export const pageOf = (id: string) => pages.get(id);
export const keepPage = (id: string, page?: Window) =>
  page ? pages.set(id, page) : pages.delete(id);
/** Every document a panel can be in, the main one first. */
export const documents = () => [
  document,
  ...[...pages.values()].flatMap((page) => (page.closed ? [] : [page.document])),
];
/** The first element that fits, whichever window it is in. */
export function anywhere<E extends Element = HTMLElement>(selector: string): E | null {
  for (const page of documents()) {
    const found = page.querySelector<E>(selector);
    if (found) return found;
  }
  return null;
}
