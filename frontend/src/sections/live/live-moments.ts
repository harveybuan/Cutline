// What the app does with the moments of a live recording. Pure, so Node can test it.

export type Moment = {
  Time: number;
  Start: number;
  End: number;
  Score: number;
  /** Messages in five seconds, and how many are usual. */
  Chat: number;
  Usual: number;
  /** Decibels above the usual level. */
  Louder: number;
  /** What was recognised: laughter, cheering, shouting and so on. */
  Sounds: string[];
  /** Proposed from what was said, so it is never saved by itself. */
  Spoken?: boolean;
};
/** What was said between two pauses. */
export type Line = { Start: number; End: number; Text: string };
export type Saved = {
  Path: string;
  Name: string;
  Start: number;
  End: number;
  Lively?: boolean;
  /** How many captions are on it. */
  Captions?: number;
};
export type Recording = {
  /** Which recording this is, so that nothing meant for one lands in another. */
  Run: number;
  Site: 'twitch' | 'youtube';
  Id: string;
  Title: string;
  /** The first and the last second that can be used. */
  From: number;
  To: number;
  Bytes: number;
  /** At this many bytes the oldest part goes. */
  Limit: number;
  /** Chat is read along. */
  Chat: boolean;
  Clips: Saved[];
  /** It broke off, and the recording waits for it to come back. */
  Away: boolean;
  /** Why it is over. */
  Ended: string | null;
};
/** Moments this strong are saved without asking, when the user wants that. */
export const STRONG = 5;

/** Most of the moment is in a clip already. */
export const covered = (m: Moment, clips: Saved[]) =>
  clips.some((c) => Math.min(c.End, m.End) - Math.max(c.Start, m.Start) >= (m.End - m.Start) / 2);
/** Something is heard there. Busy chat alone can be a raid or a giveaway. */
export const audible = (m: Moment) => m.Sounds.length > 0 || m.Louder >= 6;
/** The strong moments that can be heard and that nobody has saved yet, oldest first. */
export const due = (moments: Moment[], clips: Saved[], tried: ReadonlySet<number>) =>
  moments.filter(
    (m) => !m.Spoken && m.Score >= STRONG && audible(m) && !tried.has(m.Time) && !covered(m, clips)
  );

/** The moments an agent has not heard of: those after `after`, and those from speech that were
 * found late, behind that time, each once. `told` collects them. */
export function untold(moments: Moment[], after: number, told: Set<number>): Moment[] {
  const heard = (m: Moment) => [...told].some((t) => Math.abs(t - m.Time) < 40);
  const found = moments.filter((m) => m.Time > after || (m.Spoken && !heard(m)));
  found.forEach((m) => told.add(m.Time));
  return found;
}
/** The second a clip is about: that of its strongest moment. A heard one lasts five seconds. */
export function peakOf(moments: Moment[], from: number, to: number): number | null {
  const peak = (m: Moment) => m.Time + (m.Spoken ? 0 : 2.5);
  const inside = moments.filter((m) => peak(m) > from && peak(m) < to);
  const [best] = inside.sort((a, b) => b.Score - a.Score);
  return best ? peak(best) : null;
}

/** Why a moment stands out. */
export function reasons(m: Moment): string[] {
  const found = m.Sounds.slice(0, 2).map(capital);
  if (m.Spoken) found.push('Speech');
  const times = m.Chat / Math.max(1, m.Usual);
  if (m.Chat >= 3 && times >= 1.5) found.push(`Chat ×${times.toFixed(times < 10 ? 1 : 0)}`);
  if (m.Louder >= 4) found.push(`+${m.Louder} dB`);
  return found;
}
/** Remembers what was written down, since a model takes long and the same part is asked for again.
 * Work that goes on is shared, too. A part inside a known one is taken from it. */
export function remember<T extends { Lines: Line[] }>(
  write: (start: number, end: number, model: string) => Promise<T>
) {
  type Part = { start: number; end: number; model: string; said: Promise<T> };
  let parts: Part[] = [];
  return {
    forget: () => {
      parts = [];
    },
    async read(start: number, end: number, model: string): Promise<T> {
      let part = parts.find((k) => k.model === model && k.start <= start && k.end >= end);
      if (!part) {
        const fresh = { start, end, model, said: write(start, end, model) };
        // A failure is not worth remembering.
        fresh.said.catch(() => {
          parts = parts.filter((k) => k !== fresh);
        });
        parts = [...parts.slice(-99), fresh];
        part = fresh;
      }
      const said = await part.said;
      return { ...said, Lines: said.Lines.filter((l) => l.End > start && l.Start < end) };
    },
  };
}
/** The words nearest to the peak of a moment, short enough for its card. */
export function quoteOf(lines: Line[], time: number): string {
  const far = (l: Line) => Math.max(l.Start - time - 5, time - l.End, 0);
  const [best] = [...lines].sort((a, b) => far(a) - far(b));
  return best ? best.Text : '';
}
/** Hours only when there are some. */
export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const rest = two(Math.floor(s / 60) % 60) + ':' + two(s % 60);
  return s >= 3600 ? Math.floor(s / 3600) + ':' + rest : rest;
}
export const capital = (word: string) => word[0].toUpperCase() + word.slice(1);
/** Named after what kind of moment it is, else after what is heard, when either is known. */
export const clipName = (m: { Start: number; Sounds?: string[] }, kind?: string) => {
  const what = capital(kind ?? m.Sounds?.[0] ?? 'Moment');
  return what + ' ' + clockOf(m.Start).replaceAll(':', '.');
};
export const sizeOf = (bytes: number) =>
  bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.round(bytes / 1e6) + ' MB';
