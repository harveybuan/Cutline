// How tall the loudness graph of a clip is drawn.

/** Quiet files are drawn taller by 12 dB at most. */
const MOST_BOOST = 3.981072;

export function loudest(peaks: Uint8Array) {
  let top = 0;
  for (const peak of peaks) if (peak > top) top = peak;
  return top / 255;
}
/** The height, 0 to 1, of one column of the file's sound (`level`, 0 to 1) under the clip's gain. */
export function waveHeight(
  level: number,
  {
    peak,
    gainDb,
    boostQuiet,
    dynamic,
  }: {
    /** The loudest of the whole file. */
    peak: number;
    gainDb: number;
    boostQuiet: boolean;
    dynamic: boolean;
  }
) {
  const boost = boostQuiet ? Math.min(MOST_BOOST, Math.max(1, 1 / Math.max(peak, 1e-9))) : 1;
  const shown = level * 10 ** (gainDb / 20) * boost;
  const part = dynamic ? (20 * Math.log10(Math.max(shown, 1e-5)) + 48) / 48 : shown;
  return Math.min(1, Math.max(0, part));
}
