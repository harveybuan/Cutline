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
};
export type Saved = { Path: string; Name: string; Start: number; End: number };
export type Recording = {
  Site: 'twitch' | 'youtube';
  Id: string;
  Title: string;
  /** The first and the last second that can be used. */
  From: number;
  To: number;
  Bytes: number;
  /** Chat is read along. */
  Chat: boolean;
  Clips: Saved[];
  /** Why it is over. */
  Ended: string | null;
};
/** Moments this strong are saved without asking, when the user wants that. */
export const STRONG = 6;

/** Most of the moment is in a clip already. */
export const covered = (m: Moment, clips: Saved[]) =>
  clips.some((c) => Math.min(c.End, m.End) - Math.max(c.Start, m.Start) >= (m.End - m.Start) / 2);
/** The strong moments that nobody has saved yet, oldest first. */
export const due = (moments: Moment[], clips: Saved[], tried: ReadonlySet<number>) =>
  moments.filter((m) => m.Score >= STRONG && !tried.has(m.Time) && !covered(m, clips));

/** Why a moment stands out. */
export function reasons(m: Moment): string[] {
  const found: string[] = [];
  const times = m.Chat / Math.max(1, m.Usual);
  if (m.Chat >= 3 && times >= 1.5) found.push(`Chat ×${times.toFixed(times < 10 ? 1 : 0)}`);
  if (m.Louder >= 4) found.push(`+${m.Louder} dB`);
  return found;
}
/** Hours only when there are some. */
export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const rest = two(Math.floor(s / 60) % 60) + ':' + two(s % 60);
  return s >= 3600 ? Math.floor(s / 3600) + ':' + rest : rest;
}
export const clipName = (m: { Start: number }) => 'Moment ' + clockOf(m.Start).replaceAll(':', '.');
export const sizeOf = (bytes: number) =>
  bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.round(bytes / 1e6) + ' MB';
