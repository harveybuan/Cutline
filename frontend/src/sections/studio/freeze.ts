// What an update must wait for, and what is refused while it replaces the app.

/** The same words as the host's. */
export const SHUT = 'Cutline is installing an update. Try again after it has restarted.';
let shut = false;
/** Agent tools and exports being prepared. */
let working = 0;
/** Projects whose last save failed. The top bar can say otherwise by then. */
const unsaved = new Set<string>();

export const frozen = () => shut;
export const freeze = (on: boolean) => {
  shut = on;
};
export function unfrozen() {
  if (shut) throw Error(SHUT);
}
export const atWork = () => working > 0;
/** Run something an update has to wait for. It does not begin while one installs. */
export async function counted<T>(work: () => Promise<T>): Promise<T> {
  unfrozen();
  working += 1;
  try {
    return await work();
  } finally {
    working -= 1;
  }
}
/** Save a project, and remember it until a later save of it works. */
export async function keeping(id: string, save: () => Promise<unknown>) {
  try {
    await save();
    unsaved.delete(id);
  } catch (e) {
    unsaved.add(id);
    throw e;
  }
}
export const unsavedWork = () => unsaved.size > 0;
