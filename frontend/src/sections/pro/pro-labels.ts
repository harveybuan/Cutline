// The label colours with the names and shades the user gave them.
import type { Given } from './pro-label-names';

import { useQuery } from './pro-fields';
import { LABELS, nameOf, shadeOf } from './pro-label-names';

export function useLabels() {
  const prefs = useQuery<{ values: { labels?: { colors?: Given } } }>('prefs.get');
  const given = prefs?.values?.labels?.colors;
  return {
    /** Engine name and shown name, for a list of choices. */
    names: LABELS.map((label): [string, string] => [label, nameOf(label, given)]),
    name: (label: string) => nameOf(label, given),
    colour: (label: string) => shadeOf(label, given),
  };
}
