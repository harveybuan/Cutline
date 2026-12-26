// The sixteen label colours: their fixed names in the engine, and what the user called them.

/** Engine name: the engine's own shade, and the brighter one Cutline draws in its place. */
const SHADES: Record<string, [string, string]> = {
  Violet: ['#380ea7', '#a686d9'],
  Iris: ['#1d4a64', '#8a93e6'],
  Caribbean: ['#355418', '#35c9a5'],
  Lavender: ['#6b1c82', '#d392d8'],
  Cerulean: ['#23535a', '#3fb6dc'],
  Forest: ['#404a11', '#58a65c'],
  Rose: ['#801836', '#e87d9c'],
  Mango: ['#803f17', '#eca43c'],
  Purple: ['#590db0', '#9b59c9'],
  Blue: ['#192d94', '#4c7fe0'],
  Teal: ['#1f4d45', '#2f9e9a'],
  Magenta: ['#791c56', '#d5489b'],
  Tan: ['#6c5b47', '#c4a882'],
  Green: ['#295c2d', '#3fb050'],
  Brown: ['#583d14', '#a2744e'],
  Yellow: ['#6e6628', '#d8c740'],
};
export const LABELS = Object.keys(SHADES);
/** Script takes have two more, which cannot be renamed. */
const PLAIN: Record<string, string> = { White: '#eeeeee', Gray: '#7e8187' };
export type Given = Record<string, { name?: string; color?: string }>;

/** The colour of a label. A shade the user chose is drawn exactly as chosen. */
export function shadeOf(label: string, given: Given = {}) {
  if (label.startsWith('#')) return label;
  if (PLAIN[label]) return PLAIN[label];
  const chosen = given[label.toLowerCase()]?.color;
  const [engine, ours] = SHADES[label] ?? [];
  return chosen && chosen.toLowerCase() !== engine ? chosen : (ours ?? '#8a93e6');
}
/** What the user calls a label. */
export const nameOf = (label: string, given: Given = {}) =>
  given[label.toLowerCase()]?.name?.trim() || label;
