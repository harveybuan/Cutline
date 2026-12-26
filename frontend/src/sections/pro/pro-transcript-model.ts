// What the transcript works out for itself. No React and no engine calls, so Node can test it.
export type Word = {
  i: number;
  text: string;
  /** Ticks on the timeline. */
  start: number;
  end: number;
  speaker: string | null;
  item: number;
  clip: number;
  confidence: number;
};
export type Paragraph = { from: number; to: number; start: number; speaker: string | null };
export type Heard = { item: number; language: string; speakers: string[]; words: number };

/** Anchor and caret, both word numbers. They are the same when one word is chosen. */
export type Chosen = [number, number];

/** Where each word sits on the page, for moving up and down by line. */
export type Spot = { top: number; left: number };

const sameLine = (a: Spot, b: Spot) => Math.abs(a.top - b.top) < 4;

/** The first or last word of the caret's line. */
function lineEdge(spots: Spot[], at: number, direction: 1 | -1) {
  let to = at;
  while (spots[to + direction] && sameLine(spots[to + direction], spots[at])) to += direction;
  return to;
}

/** The word on the next line up or down that is nearest across. */
function lineStep(spots: Spot[], at: number, direction: 1 | -1) {
  const first = lineEdge(spots, at, direction) + direction;
  if (!spots[first]) return at;
  const last = lineEdge(spots, first, direction);
  let best = first;
  for (let i = first; i !== last + direction; i += direction)
    if (Math.abs(spots[i].left - spots[at].left) < Math.abs(spots[best].left - spots[at].left))
      best = i;
  return best;
}

/** The start of the caret's passage, or of the one before when it is already there. */
function passage(paragraphs: Paragraph[], at: number, direction: 1 | -1) {
  const here = paragraphs.findIndex((p) => at >= p.from && at <= p.to);
  if (here < 0) return at;
  const edge = (p: Paragraph) => (direction < 0 ? p.from : p.to);
  return edge(
    paragraphs[at === edge(paragraphs[here]) ? here + direction : here] ?? paragraphs[here]
  );
}

export type Key = { key: string; shiftKey: boolean; altKey: boolean; metaKey: boolean };

/**
 * The chosen words after a key: left and right by word, up and down by line, Home and End (or
 * Command with left and right) to the ends of a line, Option with up and down to the start and end
 * of a passage, Command with up and down to the whole text. Shift keeps the other end.
 * Undefined when the key is not one of these.
 */
export function moveBy(
  press: Key,
  chosen: Chosen,
  spots: Spot[],
  paragraphs: Paragraph[]
): Chosen | undefined {
  const last = spots.length - 1;
  if (last < 0) return undefined;
  const [anchor, caret] = chosen;
  const at = Math.min(last, Math.max(0, caret));
  const direction = /Up|Left|Home/.test(press.key) ? -1 : 1;
  let to: number;
  switch (press.key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      to = press.metaKey ? lineEdge(spots, at, direction) : at + direction;
      break;
    case 'ArrowUp':
    case 'ArrowDown':
      if (press.metaKey) to = direction < 0 ? 0 : last;
      else if (press.altKey) to = passage(paragraphs, at, direction);
      else to = lineStep(spots, at, direction);
      break;
    case 'Home':
    case 'End':
      to = lineEdge(spots, at, direction);
      break;
    default:
      return undefined;
  }
  to = Math.min(last, Math.max(0, to));
  return [press.shiftKey ? anchor : to, to];
}

export const span = ([a, b]: Chosen) => ({ from: Math.min(a, b), to: Math.max(a, b) });

export type Placed = {
  start: number;
  sourceIn: number;
  speed: number;
};
export type Transcript = {
  language: string;
  speakers: { name: string }[];
  words: { text: string; start: number; end: number; speaker?: number; confidence?: number }[];
};

/**
 * The transcript of one file with one word changed. The word is found by what it says, nearest to
 * the moment of the file that is heard there. Undefined when the file has no such word.
 */
export function corrected(
  whole: Transcript,
  word: Pick<Word, 'text' | 'start' | 'end'>,
  clip: Placed,
  text: string
): Transcript | undefined {
  const next = text.trim();
  if (!next) return undefined;
  const at = clip.sourceIn + ((word.start + word.end) / 2 - clip.start) * clip.speed;
  const away = (w: Transcript['words'][number]) => Math.abs((w.start + w.end) / 2 - at);
  const [found] = whole.words
    .map((w, i) => ({ i, away: away(w), same: w.text === word.text }))
    .filter((w) => w.same)
    .sort((a, b) => a.away - b.away);
  if (!found) return undefined;
  return {
    ...whole,
    words: whole.words.map((w, i) => (i === found.i ? { ...w, text: next, confidence: 1 } : w)),
  };
}

export const LANGUAGES: [string, string][] = [
  ['auto', 'Find it from the sound'],
  ['en', 'English'],
  ['tl', 'Filipino (Tagalog)'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['ru', 'Russian'],
  ['tr', 'Turkish'],
  ['ar', 'Arabic'],
  ['hi', 'Hindi'],
  ['id', 'Indonesian'],
  ['vi', 'Vietnamese'],
  ['th', 'Thai'],
  ['zh', 'Chinese'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
];

export const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

export type Plan = {
  items: unknown[];
  needBytes?: number;
  durationSeconds?: number;
  parts?: number;
};

/** What transcribing will cost, in words. Undefined when nothing would be transcribed. */
export function costOf(plan?: Plan) {
  if (!plan?.items.length || plan.durationSeconds === undefined) return undefined;
  const minutes = plan.durationSeconds / 60;
  const length =
    plan.items.length > 1
      ? `${plan.items.length} files, the longest ${minutes < 1 ? 'under a minute' : `about ${Math.round(minutes)} min`}`
      : minutes < 1
        ? 'Under a minute of sound'
        : `About ${Math.round(minutes)} min of sound`;
  const parts = plan.parts && plan.parts > 1 ? `, in ${plan.parts} parts` : '';
  const memory = plan.needBytes ? `. Needs about ${megabytes(plan.needBytes)} of memory` : '';
  return `${length}${parts}${memory}. It runs on this computer and nothing is sent anywhere.`;
}
