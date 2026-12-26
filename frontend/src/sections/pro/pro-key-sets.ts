// The app's own keys, kept with each named set of keys. The engine saves only its commands, so
// without this a set would come back without them.
import { actionKeys, setActionKey, resetActionKeys, defaultActionKey } from './pro-actions';

const STORE = 'cutline.action-key-sets';
/** The keys that differ from the first ones, by action. An empty text means no key. */
type Keys = Record<string, string>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function readSets(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}
function writeSets(sets: Record<string, unknown>) {
  try {
    localStorage.setItem(STORE, JSON.stringify(sets));
  } catch {
    // Without storage a set holds only the engine's keys.
  }
}

export function keepKeys(set: string) {
  const changed: Keys = {};
  for (const { id, shortcuts } of actionKeys()) {
    const key = shortcuts[0]?.keys ?? '';
    if (key !== (defaultActionKey(id) ?? '')) changed[id] = key;
  }
  writeSets({ ...readSets(), [set]: changed });
}
/** False when nothing was kept for the set, and then the keys stay as they are. */
export function bringKeys(set: string) {
  const sets = readSets();
  const found = Object.hasOwn(sets, set) ? sets[set] : undefined;
  if (!isObject(found)) return false;
  resetActionKeys();
  for (const [id, key] of Object.entries(found)) if (typeof key === 'string') setActionKey(id, key);
  return true;
}
export function dropKeys(set: string) {
  const sets = readSets();
  delete sets[set];
  writeSets(sets);
}
