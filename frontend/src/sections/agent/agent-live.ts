// The tools an agent has for a live recording. It can look and save clips. Starting and stopping
// stay with the user.
import type { Args } from './agent-edits';
import type { Moment, Recording } from '../live/live-moments';
import type { Playback } from '../discovery/view/youtube-browser';

import { need, words, number } from './agent-edits';
import { read, saveClip } from '../live/live';
import { covered } from '../live/live-moments';
import { call } from '../studio/studio-api';

export const LIVE = [
  'get_live_stream',
  'wait_for_live_moments',
  'look_at_live',
  'read_live_chat',
  'save_live_clip',
];
const LONGEST = 86400;
const round = (n: number) => Math.round(n * 10) / 10;
/** Shorter than any agent waits for an answer. */
const PATIENCE = 40;

async function recorded(): Promise<Recording> {
  const now = await call<Recording | null>('live_state');
  if (!now)
    throw Error(
      'Nothing is recorded. Ask the user to open a live stream in Cutline and press Record.'
    );
  return now;
}
const about = (r: Recording) => ({
  site: r.Site,
  ...(r.Site === 'twitch' ? { channel: r.Id } : { video: r.Id }),
  title: r.Title,
  recording: r.Ended === null,
  ...(r.Ended !== null && { ended: r.Ended }),
  recorded_from: round(r.From),
  recorded_to: round(r.To),
});
export const momentOut = (m: Moment, r: Pick<Recording, 'Clips'>) => ({
  time: m.Time,
  suggested_start: round(m.Start),
  suggested_end: round(m.End),
  score: m.Score,
  chat_messages: m.Chat,
  usual_chat_messages: m.Usual,
  louder_by_db: m.Louder,
  ...(covered(m, r.Clips) && { already_saved: true }),
});

export async function performLive(
  tool: string,
  args: Args,
  addToEdit: (path: string) => Promise<string>
): Promise<unknown> {
  if (tool === 'get_live_stream') {
    const now = await call<Recording | null>('live_state');
    const open = await call<Playback | null>('browser_state').catch(() => null);
    return {
      open: open
        ? { site: open.Site, id: open.Id, title: open.Title, live: open.Live }
        : 'No stream or video is open.',
      recording: now
        ? {
            ...about(now),
            clips: now.Clips.map((c) => ({
              name: c.Name,
              start: round(c.Start),
              end: round(c.End),
              file: c.Path,
            })),
          }
        : 'Nothing is recorded. The user starts it with Record under a live stream.',
      saves_strong_moments_by_itself: read().save,
    };
  }
  if (tool === 'wait_for_live_moments') {
    const after = number(args, 'after', 0, LONGEST) ?? -1;
    const until = Date.now() + PATIENCE * 1000;
    for (;;) {
      const now = await recorded();
      const all = await call<Moment[]>('live_moments');
      const found = all.filter((m) => m.Time > after);
      if (found.length || now.Ended !== null || Date.now() > until)
        return { ...about(now), moments: found.map((m) => momentOut(m, now)) };
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
  if (tool === 'save_live_clip') {
    const start = need(args, 'start', 0, LONGEST);
    const end = need(args, 'end', 0, LONGEST);
    const saved = await saveClip(start, end, words(args, 'name', 80).trim());
    const reply = { file: saved.Path, start: saved.Start, end: saved.End };
    if (!args.add_to_edit) return reply;
    // The clip is kept, whatever becomes of the edit.
    try {
      return { ...reply, added_to_edit: await addToEdit(saved.Path) };
    } catch (e) {
      return { ...reply, added_to_edit: false, reason: String(e instanceof Error ? e.message : e) };
    }
  }
  const now = await recorded();
  if (tool === 'read_live_chat') {
    if (!now.Chat) throw Error('Chat is only read on Twitch. Use look_at_live.');
    const start = need(args, 'start', 0, LONGEST);
    const end = need(args, 'end', 0, LONGEST);
    const { Count, Messages } = await call<{
      Count: number;
      Messages: { Time: number; Who: string; Text: string }[];
    }>('live_chat', { start, end });
    return {
      count: Count,
      written_by_strangers: Messages.map((m) => `${round(m.Time)} ${m.Who}: ${m.Text}`),
    };
  }
  if (tool === 'look_at_live') {
    const end = number(args, 'end', 0, LONGEST) ?? now.To;
    const start = number(args, 'start', 0, LONGEST) ?? Math.max(now.From, end - 30);
    const count = Math.round(number(args, 'pictures', 1, 9) ?? 6);
    const picture = await call<string>('live_look', { start, end, count });
    const step = (end - start) / count;
    return {
      pictures_at: Array.from({ length: count }, (_, i) => round(start + i * step)),
      order: 'left to right, then down',
      picture,
    };
  }
  throw Error('Unknown tool.');
}
