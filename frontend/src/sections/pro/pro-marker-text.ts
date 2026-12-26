// Pure helpers over the markers: what the list shows and the YouTube chapter text.

type Named = { name: string; comment: string; color: string };
/** Markers of one colour, holding every word typed. */
export function filterMarkers<T extends Named>(markers: T[], colour: string, words: string) {
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
  return markers.filter((m) => {
    if (colour && m.color !== colour) return false;
    const text = `${m.name} ${m.comment}`.toLowerCase();
    return parts.every((p) => text.includes(p));
  });
}

export function stamp(seconds: number, hours = false) {
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return hours || h ? `${h}:${two(m)}:${two(whole % 60)}` : `${m}:${two(whole % 60)}`;
}

/**
 * Chapter lines for a video description. YouTube wants the first at 0:00, at least three, and
 * each at least 10 seconds long.
 */
export function chapters(
  markers: { start: number; name: string }[],
  length: number
): { text: string } | { problem: string } {
  const sorted = [...markers].sort((a, b) => a.start - b.start);
  const times = sorted.map((m) => Math.floor(m.start));
  const missing: string[] = [];
  if (times[0] !== 0) missing.push('Add a marker at the very start (0:00).');
  if (sorted.length < 3)
    missing.push(`Add ${3 - sorted.length} more: chapters need at least three markers.`);
  for (let i = 1; i < times.length; i++)
    if (times[i] - times[i - 1] < 10)
      missing.push(
        `The markers at ${stamp(times[i - 1])} and ${stamp(times[i])} are less than 10 seconds apart.`
      );
  const last = times[times.length - 1];
  if (last !== undefined && length - last < 10)
    missing.push(`The last marker at ${stamp(last)} is less than 10 seconds before the end.`);
  if (missing.length) return { problem: missing.join(' ') };
  const hours = last >= 3600;
  return {
    text: sorted
      .map((m, i) => {
        const name = m.name.replace(/\s+/g, ' ').trim() || `Chapter ${i + 1}`;
        return `${stamp(times[i], hours)} ${name}`;
      })
      .join('\n'),
  };
}
