// What kind of moment it is, and moments that only the words give away. Both go by what was heard,
// said and written, never by the picture, and say nothing when that is not clear. Pure, so Node
// can test it.
import type { Line, Moment } from './live-moments';

export const KINDS = ['funny', 'joke', 'hype', 'fail', 'shock', 'rage', 'sweet', 'story'] as const;
export type Kind = (typeof KINDS)[number];
export type Sense = { Kind: Kind; Why: string };
export type Message = { Who: string; Text: string };

/** Lower case words with one space around each, so that whole phrases can be looked for. */
const plain = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}'<]+/gu, ' ')
    .trim()} `;
const has = (text: string, phrase: string) => text.includes(` ${phrase} `);
const LAUGHING = /\b(?:a?ha){2,}h?\b/;

/** Said near a moment. A phrase with two points is clear on its own. */
const SAID: [Kind, number, string[]][] = [
  ['funny', 2, ["that's so funny", 'that is so funny', "that's hilarious", "i'm dead"]],
  ['hype', 2, ["let's go", "let's goo", 'lets go', 'we did it', 'i did it', 'we won']],
  // Apart from the cheer, so that a win outweighs the surprise about it.
  ['hype', 2, ['another win', 'we win', 'i won', "that's the win", "that's a win"]],
  ['fail', 2, ["i'm so bad", 'i messed up', 'i failed', 'why did i do that', 'i threw']],
  [
    'shock',
    2,
    ['no way', 'oh my god', 'oh my gosh', "i can't believe", 'i cannot believe', 'are you kidding'],
  ],
  ['shock', 1, ['what the', 'holy']],
  ['rage', 2, ["i'm so done", 'i am so done', 'i hate this', 'this is garbage', 'are you serious']],
  ['sweet', 2, ['thank you so much', 'i love you', 'that means a lot', "that's so sweet"]],
  ['story', 2, ['story time', 'storytime', 'true story', 'so the other day', 'let me tell you']],
];
/** The beginning of a joke. Alone it says nothing: somebody has to laugh. */
const SET_UP = [
  'knock knock',
  'walks into a bar',
  'walked into a bar',
  'what do you call',
  'why did the',
  'i have a joke',
  'wanna hear a joke',
  'want to hear a joke',
  "here's a joke",
  'heard the one about',
];
/** What chat writes, as it is usually written. */
const WRITTEN: [Kind, string[]][] = [
  ['funny', ['KEKW', 'LUL', 'LULW', 'OMEGALUL', 'LMAO', 'LMFAO', 'ICANT', 'ROFL']],
  ['hype', ['POG', 'PogChamp', 'PogU', 'POGGERS', 'W', 'HYPE', 'LETS GO', "LET'S GO", 'LETSGO']],
  ['fail', ['F', 'RIP', 'Sadge', 'L']],
  ['shock', ['monkaS', 'WTF']],
  ['sweet', ['<3']],
];
const SOUNDS: Record<string, [Kind[], number, string]> = {
  laughter: [['funny'], 2, 'laughter'],
  cheering: [['hype'], 2, 'cheering'],
  applause: [['hype'], 2, 'applause'],
  clapping: [['hype'], 2, 'clapping'],
  gasp: [['shock'], 2, 'a gasp'],
  // A shout can be joy, fright or anger.
  shouting: [['hype', 'shock', 'rage'], 1, 'shouting'],
  screaming: [['hype', 'shock', 'rage'], 1, 'screaming'],
};

/** What a moment's sounds, words and chat say it is, or nothing when they do not agree. */
export function senseOf(
  moment: Pick<Moment, 'Time' | 'Sounds'> & Partial<Pick<Moment, 'End'>>,
  lines: Line[],
  chat: Message[]
): Sense | undefined {
  const points = new Map<Kind, number>();
  const why = new Map<Kind, string[]>();
  const add = (kind: Kind, worth: number, reason: string) => {
    points.set(kind, (points.get(kind) ?? 0) + worth);
    why.set(kind, [...(why.get(kind) ?? []), reason]);
  };
  for (const sound of moment.Sounds) {
    const [kinds, worth, name] = SOUNDS[sound] ?? [[], 0, ''];
    kinds.forEach((kind) => add(kind, worth, name));
  }
  // Up to the end of its clip, which for a moment from speech can be later than usual.
  const end = Math.max(moment.Time + 15, moment.End ?? 0);
  const near = lines.filter((l) => l.End > moment.Time - 20 && l.Start < end);
  const said = near.map((l) => plain(l.Text)).join('');
  for (const [kind, worth, phrases] of SAID) {
    const found = phrases.find((p) => has(said, p));
    if (found) add(kind, worth, `someone said “${found}”`);
  }
  const spokenLaugh = LAUGHING.test(said);
  if (spokenLaugh) add('funny', 2, 'spoken laughter');
  let laughing = 0;
  for (const [kind, words] of WRITTEN) {
    // Each person counts once, however much they repeat it.
    const writers = new Set<string>();
    const used = new Map<string, number>();
    for (const m of chat) {
      // "WWWW" is one long W. An address begins like that too, and is no cheer.
      const text = plain(m.Text.replace(/\bw{2,}\b(?!\.)/gi, 'W'));
      const word = words.find((w) => has(text, w.toLowerCase()));
      if (!word) continue;
      writers.add(m.Who);
      used.set(word, (used.get(word) ?? 0) + 1);
    }
    if (kind === 'funny') laughing = writers.size;
    if (writers.size < 2) continue;
    const [[most]] = [...used].sort((a, b) => b[1] - a[1]);
    add(kind, writers.size < 3 ? 1 : writers.size < 6 ? 2 : 3, `chat wrote ${most}`);
  }
  const laughter = moment.Sounds.includes('laughter') || spokenLaugh || laughing >= 2;
  if (laughter && SET_UP.some((p) => has(said, p))) {
    points.set('joke', (points.get('funny') ?? 0) + 2);
    why.set('joke', ['a joke set-up', ...(why.get('funny') ?? ['laughter'])]);
    points.delete('funny');
  }
  const [best, next] = [...points].sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < 2 || (next && best[1] - next[1] < 1)) return undefined;
  const reasons = why.get(best[0])!.join(', and ');
  return { Kind: best[0], Why: reasons[0].toUpperCase() + reasons.slice(1) };
}

/** Phrases that are a moment by themselves. */
const VERY_STRONG = [
  "that's so funny",
  'that is so funny',
  "that's hilarious",
  "i can't believe",
  'i cannot believe',
  'story time',
  'storytime',
  "you won't believe",
];
/** Phrases that need a second one near them. */
const STRONG = [
  'no way',
  'oh my god',
  'oh my gosh',
  'another win',
  'we won',
  "let's go",
  'lets go',
  'what the hell',
  'holy',
  ...SET_UP,
];
/** Seconds: two signs this close belong together, and moments are this far apart. */
const TOGETHER = 15;
const APART = 40;
const LEAD = 20;
const TAIL = 10;

/** Moments in what was said, away from the ones that are `known` and inside `span`. */
export function spokenMoments(
  lines: Line[],
  known: { Time: number }[],
  span = { From: 0, To: Infinity }
): Moment[] {
  const signs = lines.flatMap((line) => {
    const text = plain(line.Text);
    const found = [...VERY_STRONG, ...STRONG].filter((p) => has(text, p));
    if (LAUGHING.test(text)) found.push('haha');
    return found.map((p) => ({ line, strong: VERY_STRONG.includes(p) }));
  });
  signs.sort((a, b) => a.line.Start - b.line.Start);
  const near = (i: number, j: number) =>
    !!signs[j] && Math.abs(signs[i].line.Start - signs[j].line.Start) <= TOGETHER;
  /** The boundary of the line that a time falls into. */
  const snap = (time: number, side: 'Start' | 'End') =>
    lines.find((l) => l.Start < time && l.End > time)?.[side] ?? time;
  const found: Moment[] = [];
  let last = -Infinity;
  signs.forEach(({ line, strong }, i) => {
    const Time = line.Start;
    if (Time < span.From || Time - last < APART) return;
    if (!(strong || near(i, i - 1) || near(i, i + 1))) return;
    last = Time;
    if (known.some((m) => Math.abs(m.Time - Time) < APART)) return;
    const after = signs.filter((s) => s.line.Start >= Time && s.line.Start - Time <= TOGETHER);
    const end = Math.max(...after.map((s) => s.line.End));
    found.push({
      Time,
      Start: Math.max(span.From, snap(Time - LEAD, 'Start')),
      End: Math.min(span.To, snap(end + TAIL, 'End')),
      Score: 3,
      Chat: 0,
      Usual: 0,
      Louder: 0,
      Sounds: [],
      Spoken: true,
    });
  });
  return found;
}

/** Put a new reading of the stretch from `from` to `to` into what was read before. Readings
 * overlap a little, and a line is taken from the one that holds its middle. */
export function joined(old: Line[], fresh: Line[], from: number, to: number): Line[] {
  const middle = (l: Line) => (l.Start + l.End) / 2;
  return [
    ...old.filter((l) => middle(l) < from || middle(l) >= to),
    ...fresh.filter((l) => middle(l) >= from),
  ].sort((a, b) => a.Start - b.Start);
}
