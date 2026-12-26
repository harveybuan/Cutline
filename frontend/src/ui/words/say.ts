// Shows the interface in the language the user chose. English stays in the code and is the key. A
// text without a translation is shown in English. No React, so Node can test it.

/** By English text. `{0}`, `{1}` stand for names and numbers filled in by the page. */
export type Words = Record<string, string>;
type Pattern = {
  find: RegExp;
  order: number[];
  to: string;
  weak: boolean;
  /** What is filled in is a word of the app, too. */
  ours: boolean;
  size: number;
};
/** Everywhere else a name the user gave could be filled in, and that is never translated. */
const OURS = ['Open {0}', 'All panels in {0}'];

let words: Words | undefined;
let patterns: Pattern[] = [];
/** What was looked up before, as the page asks for the same texts again and again. */
let known = new Map<string, string>();
const MOST = 4000;

const LETTERS = /\p{L}{2}/u;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pattern(from: string, to: string): Pattern {
  const order: number[] = [];
  const parts = from.split(/\{(\d+)\}/);
  const find = parts
    .map((part, i) => {
      if (i % 2 === 0) return escape(part);
      order.push(Number(part));
      return '(.+?)';
    })
    .join('');
  const letters = parts.filter((_, i) => i % 2 === 0).join('');
  const size = letters.replace(/[^\p{L}]/gu, '').length;
  // “{0} of {1}” and “In {0}” would also fit the name of a clip, so they need numbers.
  return {
    find: new RegExp(`^${find}$`, 'su'),
    order,
    to,
    size,
    ours: OURS.includes(from),
    weak: size < (from.startsWith('{') ? 6 : 4),
  };
}

/** Use these words from now on, or English without any. */
export function setWords(next?: Words) {
  words = next;
  known = new Map();
  patterns = Object.entries(next ?? {})
    .filter(([from]) => /\{\d+\}/.test(from))
    .map(([from, to]) => pattern(from, to))
    .filter((p) => p.size > 0)
    // The most exact one first.
    .sort((a, b) => b.size - a.size);
}

function fill({ find, order, to, weak, ours }: Pattern, text: string) {
  const found = find.exec(text);
  if (!found) return undefined;
  const values = found.slice(1);
  if (weak && !values.every((v) => /\d/.test(v))) return undefined;
  return to.replace(/\{(\d+)\}/g, (_, n: string) => {
    const value = values[order.indexOf(Number(n))] ?? '';
    return ours && words && Object.hasOwn(words, value) ? words[value] : value;
  });
}

/** A text of the interface in the chosen language. */
export function say(text: string): string {
  if (!words || !LETTERS.test(text)) return text;
  const before = known.get(text);
  if (before !== undefined) return before;
  const tidy = text.trim();
  let said = Object.hasOwn(words, tidy) ? words[tidy] : undefined;
  for (let i = 0; said === undefined && i < patterns.length; i++) said = fill(patterns[i], tidy);
  const whole = said === undefined ? text : /^\s*/.exec(text)![0] + said + /\s*$/.exec(text)![0];
  if (known.size >= MOST) known.clear();
  known.set(text, whole);
  return whole;
}

const PROPS = ['label', 'title', 'placeholder', 'aria-label', 'helperText', 'alt'];
type Props = Record<string, unknown>;

/** Text and values side by side are one sentence. What React has to draw between them stays. */
function children(list: unknown[]): unknown[] {
  let changed = false;
  const next = [...list];
  for (let from = 0; from < next.length; from++) {
    let to = from;
    while (to < next.length && ['string', 'number'].includes(typeof next[to])) to++;
    if (to === from) continue;
    const text = next.slice(from, to).join('');
    const said = say(text);
    if (said !== text) {
      changed = true;
      next.fill(null, from, to);
      next[from] = said;
    }
    from = to;
  }
  return changed ? next : list;
}

/**
 * The same for everything an element shows. A component of the app gets its texts as they are,
 * because it shows them in elements of its own. `translate="no"` marks what the user wrote.
 */
export function spoken<P>(type: unknown, props: P): P {
  if (!words || typeof type === 'function' || !props) return props;
  const from = props as Props;
  let next: Props | undefined;
  const put = (key: string, value: unknown) => {
    if (value !== from[key]) (next ??= { ...from })[key] = value;
  };
  const own = from.translate === 'no';
  // What it is called for a screen reader is still the app's own sentence.
  for (const key of own ? ['aria-label'] : PROPS)
    if (typeof from[key] === 'string') put(key, say(from[key]));
  if (own) return (next ?? props) as P;
  if (typeof from.children === 'string') put('children', say(from.children));
  else if (Array.isArray(from.children)) put('children', children(from.children));
  return (next ?? props) as P;
}
