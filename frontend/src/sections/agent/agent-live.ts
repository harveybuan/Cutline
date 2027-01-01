// The tools an agent has for a live recording. It can look and save clips. Starting and stopping
// stay with the user.
import type { Args } from './agent-edits';
import type { Sense } from '../live/live-sense';
import type { Moment, Recording } from '../live/live-moments';
import type { Playback } from '../discovery/view/youtube-browser';

import { need, words, number } from './agent-edits';
import { KINDS } from '../live/live-sense';
import { untold, covered } from '../live/live-moments';
import {
  read,
  saveClip,
  allMoments,
  generation,
  stillStudying,
  words as wordsOf,
} from '../live/live';
import { call } from '../studio/studio-api';

export const LIVE = [
  'get_live_stream',
  'wait_for_live_moments',
  'listen_to_live',
  'look_at_live',
  'read_live_chat',
  'read_live_speech',
  'save_live_clip',
];
const LONGEST = 86400;
const round = (n: number) => Math.round(n * 10) / 10;
/** Shorter than any agent waits for an answer. */
const PATIENCE = 40;
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** A moment's kind is worked out just after it was found, so it is worth a short wait. */
async function studied(moments: Moment[], from: number, last: number) {
  const until = Math.min(last, Date.now() + 8000);
  const waits = () => moments.some((m) => m.Start >= from && !(m.Time in read().senses));
  while (waits() && Date.now() < until) await pause(Math.min(500, until - Date.now()));
}
/** The moments the agent has heard of, in this recording. */
let told = { recording: -1, times: new Set<number>() };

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
  ...(r.Away && { note: 'The stream broke off. The recording waits for it to come back.' }),
  ...(r.Ended !== null && { ended: r.Ended }),
  recorded_from: round(r.From),
  recorded_to: round(r.To),
});
export const momentOut = (m: Moment, r: Pick<Recording, 'Clips'>, sense?: Sense) => ({
  time: m.Time,
  ...(sense && { kind: sense.Kind, why: sense.Why }),
  ...(m.Spoken && { found_by: 'speech' }),
  suggested_start: round(m.Start),
  suggested_end: round(m.End),
  score: m.Score,
  chat_messages: m.Chat,
  usual_chat_messages: m.Usual,
  louder_by_db: m.Louder,
  ...(m.Sounds.length > 0 && { heard: m.Sounds }),
  ...(covered(m, r.Clips) && { already_saved: true }),
});

type Heard = {
  Levels: number[];
  Loudest: number;
  Hits: number[];
  Quiet: [number, number][];
  Beat: { Bpm: number; Steady: number; Times: number[] } | null;
  Sounds: { Name: string; Start: number; End: number; Sure: number }[];
  CutStart: number;
  CutEnd: number;
  Louder: number;
  StandsOut: boolean;
  Picture: string;
  /** Where the listening ended, which can be before what was asked for. */
  End: number;
};
const listen = (start: number, end: number) => call<Heard>('live_listen', { start, end });
/** Something is heard in at least one part. As much is listened to at once as the host allows. */
async function standsOut(start: number, end: number) {
  // A rest of less than a second has nothing to tell.
  for (let from = start; end - from >= 1; from += 300)
    if ((await listen(from, Math.min(end, from + 300))).StandsOut) return true;
  return false;
}
/** Short enough for an agent to read, with times to a tenth of a second. */
export const heardOut = (h: Heard, start: number) => ({
  stands_out: h.StandsOut,
  sounds: h.Sounds.map((s) => `${round(s.Start)}-${round(s.End)} ${s.Name} ${s.Sure.toFixed(2)}`),
  loudest_at: round(h.Loudest),
  louder_than_usual_by_db: h.Louder,
  loudness_from: round(start),
  loudness_of_each_second_db: h.Levels,
  hits_at: h.Hits.map(round),
  pauses: h.Quiet.map(([a, b]) => `${round(a)}-${round(b)}`),
  beat: h.Beat
    ? { bpm: h.Beat.Bpm, steady: h.Beat.Steady, first_beats_at: h.Beat.Times.slice(0, 8) }
    : 'none',
  suggested_cut: {
    start: Math.round(h.CutStart * 100) / 100,
    end: Math.round(h.CutEnd * 100) / 100,
  },
  checked_to: round(h.End),
  picture: h.Picture,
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
      speech_to_text: read().speech ? 'on' : 'off',
    };
  }
  if (tool === 'wait_for_live_moments') {
    const after = number(args, 'after', 0, LONGEST) ?? -1;
    const until = Date.now() + PATIENCE * 1000;
    for (;;) {
      const now = await recorded();
      // Asked before the moments are read, so that the last ones are not missed.
      const checking = now.Ended !== null && stillStudying(now);
      const all = allMoments(await call<Moment[]>('live_moments'));
      if (told.recording !== generation()) told = { recording: generation(), times: new Set() };
      const found = untold(all, after, told.times);
      const finished = now.Ended !== null && !checking;
      if (found.length || finished || Date.now() >= until) {
        await studied(found, now.From, until);
        const { senses } = read();
        return {
          ...about(now),
          ...(checking && {
            still_checking: true,
            note: 'Speech is still being written down. Call again for the moments it brings.',
          }),
          moments: found.map((m) => momentOut(m, now, senses[m.Time])),
        };
      }
      await pause(Math.max(0, Math.min(2000, until - Date.now())));
    }
  }
  if (tool === 'save_live_clip') {
    const start = need(args, 'start', 0, LONGEST);
    const end = need(args, 'end', 0, LONGEST);
    const name = words(args, 'name', 80).trim();
    const kind = args.kind === undefined ? undefined : words(args, 'kind', 20);
    if (kind !== undefined && !(KINDS as readonly string[]).includes(kind))
      throw Error('kind must be one of: ' + KINDS.join(', ') + '.');
    const why = args.why === undefined ? undefined : words(args, 'why', 200).trim();
    // The times are from this recording, and another may begin while the clip is prepared.
    const { Run } = await recorded();
    // A clip needs a reason. An agent that sees one in a quiet moment has to name it.
    if (end - start > 600) throw Error('A clip can be at most 600 seconds long.');
    if (!args.because && !(await standsOut(start, end)))
      throw Error(
        'Nothing stands out in the sound from ' +
          round(start) +
          ' to ' +
          round(end) +
          '. Choose a part around a moment from wait_for_live_moments, or pass because with what ' +
          'can be seen or read there that makes it worth keeping.'
      );
    const lively = args.lively !== false && read().lively;
    const saved = await saveClip(start, end, name, lively, Run);
    const reply = {
      file: saved.Path,
      start: saved.Start,
      end: saved.End,
      lively: !!saved.Lively,
      captions: saved.Captions ?? 0,
      ...(kind && { kind }),
      ...(why && { why }),
    };
    if (!args.add_to_edit) return reply;
    // The clip is kept, whatever becomes of the edit.
    try {
      return { ...reply, added_to_edit: await addToEdit(saved.Path) };
    } catch (e) {
      return { ...reply, added_to_edit: false, reason: String(e instanceof Error ? e.message : e) };
    }
  }
  const now = await recorded();
  if (tool === 'read_live_speech') {
    if (!read().speech)
      throw Error(
        'Speech to text is off. The user turns it on with the arrow beside Record, under Know ' +
          'what is said. Until then use listen_to_live and read_live_chat.'
      );
    const start = need(args, 'start', 0, LONGEST);
    // What is written down is remembered by its range, so the range must be the recorded one.
    const end = Math.min(need(args, 'end', 0, LONGEST), now.To);
    if (end - start < 0.5) throw Error(`Only ${round(now.From)} to ${round(now.To)} are recorded.`);
    const said = await Promise.race([wordsOf(start, end), pause(PATIENCE * 1000)]);
    if (!said)
      return {
        still_writing: true,
        // Not rounded: another range would be written down afresh.
        start,
        end,
        note: 'This takes longer. Call read_live_speech again with exactly this start and end.',
      };
    return {
      checked_to: round(end),
      language: said.Language,
      said_by_strangers: said.Lines.map((l) => `${round(l.Start)}-${round(l.End)} ${l.Text}`),
      note: 'A model wrote this down. Names and words can be wrong, above all over music.',
    };
  }
  if (tool === 'read_live_chat') {
    if (!now.Chat) throw Error('Chat is only read on Twitch. Use look_at_live.');
    const start = need(args, 'start', 0, LONGEST);
    const end = Math.min(need(args, 'end', 0, LONGEST), now.To);
    if (end - start < 0.5) throw Error(`Only ${round(now.From)} to ${round(now.To)} are recorded.`);
    const { Count, Messages } = await call<{
      Count: number;
      Messages: { Time: number; Who: string; Text: string }[];
    }>('live_chat', { start, end });
    return {
      checked_to: round(end),
      count: Count,
      written_by_strangers: Messages.map((m) => `${round(m.Time)} ${m.Who}: ${m.Text}`),
    };
  }
  /** The range asked for, ending where the recording does at the latest. */
  const range = () => {
    const end = Math.min(number(args, 'end', 0, LONGEST) ?? now.To, now.To);
    const start = number(args, 'start', 0, LONGEST) ?? Math.max(now.From, end - 30);
    return { start, end };
  };
  if (tool === 'listen_to_live') {
    const { start, end } = range();
    return heardOut(await listen(start, end), start);
  }
  if (tool === 'look_at_live') {
    const { start, end } = range();
    const count = Math.round(number(args, 'pictures', 1, 9) ?? 6);
    const seen = await call<{ Picture: string; End: number }>('live_look', { start, end, count });
    const step = (seen.End - start) / count;
    return {
      checked_to: round(seen.End),
      pictures_at: Array.from({ length: count }, (_, i) => round(start + i * step)),
      order: 'left to right, then down',
      picture: seen.Picture,
    };
  }
  throw Error('Unknown tool.');
}
