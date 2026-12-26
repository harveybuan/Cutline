// Playing parts of the edit, and reaching whichever monitor is on show.
import type { Kind, Stream, Prefs } from './pro-viewer-transport-math';

import { TICKS } from './engine-types';
import { playRange, readPrefs } from './pro-viewer-transport-math';
import { read, play, seek, pause, query, notify, readPlayhead } from './engine';

/** What the Source monitor does for an action. It is there only while that monitor is on show. */
export type SourceControl = {
  play: (kind: Kind) => unknown;
  loop: () => unknown;
  shuttle: (speed: number) => unknown;
  step: (frames: -1 | 1, many: boolean) => unknown;
  mark: (command: string) => unknown;
  place: (insert: boolean, stream: Stream) => unknown;
  exportFrame: () => unknown;
};
let source: SourceControl | undefined;
export const readSource = () => source;
export function setSource(control: SourceControl) {
  source = control;
  return () => {
    if (source === control) source = undefined;
  };
}

/** The preferences for playing around a place and for the big step. */
export const playPrefs = async (): Promise<Prefs> =>
  readPrefs((await query<{ values?: unknown }>('prefs.get').catch(() => undefined))?.values);

export const NOTHING = 'There is nothing to play there.';

export async function playProgram(kind: Kind, loop: boolean) {
  const prefs = await playPrefs();
  const { state, sequence } = read();
  if (!state?.duration || !sequence) return notify(NOTHING, true);
  const { num, den } = sequence.settings.frame_rate;
  const mark = (at: number | null) => (at === null ? null : at / TICKS);
  const part = playRange(
    kind,
    {
      playhead: readPlayhead(),
      markIn: mark(sequence.in),
      markOut: mark(sequence.out),
      start: 0,
      end: state.duration,
      fps: num / den,
    },
    prefs
  );
  if (!part) return notify(NOTHING, true);
  const { from, to, rest } = part;
  await pause();
  await play({
    from,
    to,
    at: from,
    loop: loop && kind === 'inToOut',
    ...(rest !== undefined && { ended: () => seek(rest) }),
  });
}

/** A quarter of the normal speed, without sound. */
export async function playSlow(direction: -1 | 1) {
  await pause();
  await play({ speed: direction / 4 });
}
