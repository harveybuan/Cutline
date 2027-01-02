// What an agent can do in the full editor. It gets the same commands as the user, except the ones
// that belong to the user alone.
import type { Traced } from './pro-shapes-model';
import type { Look } from './pro-upscale-model';
import type { Command, EffectInfo } from './engine-types';

import type { Found, Subject } from './pro-object-model';
import type { Slot, LookLibrary } from './pro-looks-model';

import { findLooks } from './pro-looks-model';
import { ask, query, refresh, jobBegan } from './engine';
import { OWN, HIDDEN_FIELDS } from './pro-commands';

type Args = Record<string, unknown>;
type Step = { command: string; input?: Args };

/**
 * What agents may run. Everything else is refused, so a command that a newer engine brings stays
 * with the user until somebody has looked at it.
 */
const ALLOWED = [
  /^(timeline|sequence|trim|playhead|effects|markers|clip|edit|captions|graphics|masks|multicam)\./,
  /^(mixer|clipMixer|essentialSound|lumetri|source|transcript|history|project)/,
  /^file\.(import|importImageSequence|importAaf|new(Sequence|SequenceFromClip|Bin|BinFromSelection|SearchBin|OfflineFile|AdjustmentLayer|BarsAndTone|BlackVideo|ColorMatte|CountingLeader|TransparentVideo))$/,
  /^presets\.(list|apply|applyEffect)$/,
  /^media\.(status|colorInfo|rawInfo|relink|findMissing|detachProxies)$/,
  /^(lut\.list|fonts\.list|scopes\.read|state\.inspect|jobs\.(list|cancel)|command\.list|metadata\.(get|set)|perf\.stats)$/,
  /^tts\.(voices|create|edit|inspect)$/,
];
/** Inside those families: files on disk, other programs, settings, downloads and history. */
const NOT = [
  /\.(export\w*|downloadModel|removeModel|savePreset|deletePreset|editOriginal|clear)$/,
  /^graphics\.template\./,
  /^captions\.stylePreset\.(save|delete)$/,
  /^clip\.extractAudio$/,
  /^sequence\.deleteRender/,
  /^history\.deleteRedoable$/,
  // Saved with the settings, not with the edit.
  /^sequence\.selectionFollowsPlayhead$/,
  // These have tools of their own, because a group cannot take them back.
  /^edit\.(undo|redo)$/,
  /^lumetri\.presetThumbnails$/,
  /^project\.(cleanUp|configureRetention|recovery|restore|ingest|preview|view|columns|sort|freeform)/,
  /^edit\.pasteMedia$/,
  /^effects\.setDefaultTransition$/,
];
/** Clearing the selection from the timeline is an edit like any other. */
const FINE = ['edit.clear'];
/** The only commands that take a file. All of them read it. */
const READS = [
  'file.import',
  'file.importImageSequence',
  'file.importAaf',
  'captions.import',
  'graphics.newFromFile',
  'lumetri.setInputLut',
  'lumetri.setLook',
  'media.relink',
];
const PLACES = ['path', 'paths', 'dir', 'folder', 'destination'];
export function refusal(command: string, input: Args = {}) {
  const allowed =
    !OWN[command] &&
    ALLOWED.some((rule) => rule.test(command)) &&
    (FINE.includes(command) || !NOT.some((rule) => rule.test(command)));
  if (!allowed)
    return command + ' is for the user.' + (/export/i.test(command) ? ' Use export_edit.' : '');
  // A mask has a path too, which is a shape.
  const place = PLACES.find((name) => name in input);
  if (place && !READS.includes(command) && !/^(masks|effects)\./.test(command))
    return command + ' does not take ' + place + ' from an agent.';
  return undefined;
}

/** Commands and effects whose words all match, best first. */
export function search<T>(list: T[], words: string, text: (item: T) => string, limit = 25) {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return list
    .map((item) => {
      const hay = text(item).toLowerCase();
      return { item, hits: wanted.filter((w) => hay.includes(w)).length };
    })
    .filter((r) => r.hits)
    .sort((a, b) => b.hits - a.hits)
    .filter((r, _, all) => r.hits === all[0].hits || r.hits > 1)
    .slice(0, limit)
    .map((r) => r.item);
}

function stepsOf(args: Args): Step[] {
  const steps = args.steps;
  if (!Array.isArray(steps) || !steps.length || steps.length > 200)
    throw Error('steps must be a list of 1 to 200 commands.');
  return steps.map((step) => {
    if (typeof step?.command !== 'string') throw Error('Every step needs a command.');
    const input: Args = step.input && typeof step.input === 'object' ? step.input : {};
    const no = refusal(step.command, input);
    if (no) throw Error(no);
    const hidden = HIDDEN_FIELDS[step.command]?.find((name) => input[name]);
    if (hidden) throw Error(hidden + ' is for the user.');
    return { command: step.command, input };
  });
}

/** Where an agent points at, in parts of the picture it saw: a box, or a point, and corrections. */
export function clicksOf({ x, y, box, add, remove }: Args) {
  const inside = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
  const points = (list: unknown, name: string, kind: 0 | 1) => {
    if (list === undefined) return [];
    if (
      !Array.isArray(list) ||
      !list.every((p) => Array.isArray(p) && p.length === 2 && p.every(inside))
    )
      throw Error(name + ' must be a list of [x, y], each from 0 to 1.');
    return list.map(([a, b]) => [a, b, kind]);
  };
  const more = [...points(add, 'add', 1), ...points(remove, 'remove', 0)];
  if (box !== undefined) {
    if (!Array.isArray(box) || box.length !== 4 || !box.every(inside))
      throw Error('box must be [left, top, right, bottom], each from 0 to 1.');
    return [[box[0], box[1], 2], [box[2], box[3], 3], ...more];
  }
  if (!inside(x) || !inside(y)) throw Error('Give a box, or x and y, each from 0 to 1.');
  return [[x, y, 1], ...more];
}

/** What find_subjects found, chosen by its number: exact also on a clip that is turned. */
async function clicksOn(args: Args) {
  const request = { clip: args.clip, seconds: args.time };
  const { subjects } = await ask<{ subjects: Subject[] }>('object.subjects', request);
  const found = subjects.find((s) => s.number === args.subject);
  if (!found) throw Error('There is no such subject at this time. Call find_subjects again.');
  const [x0, y0, x1, y1] = found.box;
  const none = { box: [0, 0, 1, 1], add: args.add, remove: args.remove };
  if (clicksOf(none).length > 2)
    throw Error('add and remove go with a box or a point, not with subject.');
  return [
    [x0, y0, 2],
    [x1, y1, 3],
  ];
}

type Job = {
  id: number;
  done: number;
  total: number;
  status: string;
  finished: boolean;
  etaSeconds: number | null;
  result: { error?: string } | null;
};
/** Seconds an agent is kept waiting before it is told to ask again. */
const PATIENCE = 40;
/** Waits for a job, but not forever: agents give up on tools that are silent. */
export async function followed(
  job: number,
  read: () => Promise<Job[]> = () => query<Job[]>('jobs.list'),
  pause = (ms: number) => new Promise((done) => setTimeout(done, ms)),
  tool = 'track_object'
) {
  for (let waited = 0; ; waited += 0.5) {
    const now = (await read()).find((j) => j.id === job);
    if (!now) throw Error('There is no such job.');
    if (now.finished) {
      if (now.result?.error) throw Error(now.result.error);
      return { finished: true, frames: now.done, says: now.status };
    }
    if (waited >= PATIENCE) {
      const left = now.etaSeconds === null ? {} : { seconds_left: Math.round(now.etaSeconds) };
      const next = `Call ${tool} again with only this job. The user can go on editing.`;
      return { finished: false, job, frames: now.done, of: now.total, ...left, next };
    }
    await pause(500);
  }
}
/** Waits for a clip to become one film. */
const filmed = (job: number) => followed(job, undefined, undefined, 'rasterize');
/** Waits for the larger picture of a clip. */
const enlarged = (job: number) => followed(job, undefined, undefined, 'upscale_clip');
const clipOf = ({ clip }: Args) => {
  if (!Number.isInteger(clip)) throw Error('clip is required.');
  return clip as number;
};
/** The mask a tool is about, as mask_object gave it. */
function maskOf({ clip, effect, mask }: Args) {
  if (!Number.isInteger(clip)) throw Error('clip is required.');
  if (!Number.isInteger(effect)) throw Error('effect is required. mask_object gives it.');
  if (mask !== undefined && !Number.isInteger(mask)) throw Error('mask must be a number.');
  return { clip, effect, mask: mask ?? 0 };
}
const timeOf = ({ time }: Args) => {
  if (typeof time !== 'number' || !(time >= 0)) throw Error('time is required.');
  return time;
};

/** Undefined when the tool is not one of the full editor's. */
export async function performFull(tool: string, args: Args): Promise<unknown> {
  switch (tool) {
    case 'get_full_edit':
      if (args.clip !== undefined) return ask('clip', { clip: args.clip });
      return {
        sequence: await query('sequence.inspect'),
        project: await query('project.inspect'),
        youtube: await ask('youtube'),
      };
    case 'find_commands': {
      if (typeof args.words !== 'string' || !args.words.trim()) throw Error('words is required.');
      const commands =
        args.kind === 'effects'
          ? []
          : search(
              (await ask<Command[]>('commands')).filter((c) => !refusal(c.id)),
              args.words,
              (c) => [c.id, c.label, ...c.menu].join(' ')
            ).map(({ id, label, params, blocked }) => ({
              id,
              label,
              input: params,
              ...(blocked && { blocked }),
            }));
      const effects =
        args.kind === 'commands'
          ? []
          : search(
              await query<EffectInfo[]>('effects.list', { detail: true }),
              args.words,
              (e) => [e.id, e.name, e.path].join(' '),
              8
            ).map(({ id, name, kind, paramInfo }) => ({ id, name, kind, parameters: paramInfo }));
      return { commands, effects };
    }
    case 'run_commands': {
      const steps = stepsOf(args);
      const label = typeof args.label === 'string' && args.label.trim() ? args.label : 'Agent edit';
      const { results } = await ask<{ results: unknown[] }>('group', { label, steps });
      await refresh();
      return { results };
    }
    case 'list_looks': {
      const words = typeof args.words === 'string' ? args.words : '';
      const slot: Slot = args.slot === 'camera' ? 'camera' : 'look';
      const found = findLooks((await ask<LookLibrary>('library')).looks, { slot, words });
      // Where files lie on this Mac is nobody's business but the user's.
      const looks = found.slice(0, 60).map(({ id, name, folder, slot: made, kind, favourite }) => ({
        id,
        name,
        folder,
        slot: made,
        ...(kind === 'grade' && { saved_by_user: true }),
        ...(favourite && { favourite }),
      }));
      return { looks, ...(found.length > looks.length && { more: found.length - looks.length }) };
    }
    case 'apply_look': {
      const { look, clips, strength, slot, effect } = args;
      if (typeof look !== 'string') throw Error('look is required. list_looks gives the ids.');
      if (!Array.isArray(clips) || !clips.length || !clips.every(Number.isInteger))
        throw Error('clips must be a list of clip ids.');
      if (effect !== undefined && (!Number.isInteger(effect) || clips.length > 1))
        throw Error('effect is the number of one effect, for one clip.');
      const { result } = await ask<{ result: unknown }>('library.apply', {
        id: look,
        clips,
        strength,
        slot,
        effect,
      });
      await refresh();
      return result;
    }
    case 'find_subjects': {
      const request = { clip: clipOf(args), seconds: timeOf(args), frame: true };
      const { subjects } = await ask<{ subjects: Subject[] }>('object.subjects', request);
      return {
        subjects: subjects.map(({ number, kind, sure, box }) => ({
          subject: number,
          kind,
          sure,
          box,
        })),
      };
    }
    case 'mask_object': {
      const { clip, time, use, outside, fine } = args;
      if (!Number.isInteger(clip)) throw Error('clip is required.');
      if (typeof time !== 'number' || !(time >= 0)) throw Error('time is required.');
      const request =
        args.subject === undefined
          ? { clip, seconds: time, frame: true, clicks: clicksOf(args) }
          : { clip, seconds: time, clicks: await clicksOn(args) };
      const part = ['small', 'medium', 'large'].indexOf(String(args.size));
      const asked = { ...request, ...(part >= 0 && { part }) };
      const found = await ask<Found>('object.find', asked);
      const seen = {
        covers: Math.round(found.share * 1000) / 1000,
        sure: Math.round(found.good * 100) / 100,
        pieces: found.outlines.filter((o) => !o.hole).length,
      };
      if (use === undefined) return { ...seen, changed: false };
      const { result } = await ask<{ result: { effect: number; mask: number; masks: number } }>(
        'object.mask',
        { ...asked, use, fine, outside: outside === true }
      );
      await refresh();
      const { effect, mask, masks } = result;
      return { ...seen, changed: true, effect, mask, masks };
    }
    case 'track_object': {
      if (args.job !== undefined) {
        if (!Number.isInteger(args.job)) throw Error('job must be a number.');
        return followed(args.job as number);
      }
      const at = { ...maskOf(args), seconds: timeOf(args) };
      const direction = args.direction ?? 'both';
      const { zoom } = args;
      const { job } = await ask<{ job: number }>('object.follow', { ...at, direction, zoom });
      jobBegan();
      const done = await followed(job);
      await refresh();
      return done;
    }
    case 'attach_to_object': {
      const at = { ...maskOf(args), seconds: timeOf(args) };
      const { attach, center, zoom, size } = args;
      if ((attach === undefined) === (center !== true))
        throw Error('Give attach, the id of a clip that goes along, or center: true.');
      if (attach !== undefined && !Number.isInteger(attach))
        throw Error('attach must be the id of a clip.');
      const { result } = center
        ? await ask<{ result: unknown }>('object.center', { ...at, zoom })
        : await ask<{ result: unknown }>('object.attach', { ...at, to: attach, size: !!size });
      await refresh();
      return result;
    }
    case 'vectorize': {
      const { kind, colors, detail, background, preview } = args;
      const request = {
        ...{ clip: clipOf(args), seconds: timeOf(args), kind, colors, detail },
        alone: background === false,
      };
      if (preview === true) {
        const found = await ask<Traced>('shapes.trace', request);
        const { width, height, shapes, layers, dropped, colors: seen, still } = found;
        const told = { width, height, shapes, layers, dropped, colors: seen };
        return { ...told, replaces_clip: still, changed: false };
      }
      type Made = { clip: number; layers: number; dropped: number; replaced: boolean };
      const { result } = await ask<{ result: Made }>('shapes.make', request);
      await refresh();
      return { ...result, changed: true };
    }
    case 'rasterize': {
      if (args.job !== undefined) {
        if (!Number.isInteger(args.job)) throw Error('job must be a number.');
        return filmed(args.job as number);
      }
      const { job } = await ask<{ job: number }>('raster.start', {
        clip: clipOf(args),
        size: args.size,
      });
      jobBegan();
      const done = await filmed(job);
      await refresh();
      return done;
    }
    case 'upscale_clip': {
      if (args.job !== undefined) {
        if (!Number.isInteger(args.job)) throw Error('job must be a number.');
        return enlarged(args.job as number);
      }
      const how = { times: args.times, way: args.way, strength: args.strength };
      const clip = clipOf(args);
      if (args.preview === true) {
        const seconds = timeOf(args);
        const look = await ask<Look>('upscale.look', { clip, seconds, ...how });
        const { from, to, still, frames } = look;
        const takes = {
          seconds: Math.round(look.seconds),
          megabytes: Math.round(look.bytes / 1e6),
        };
        return { from, to, still, frames, takes, changed: false, picture: look.after.url };
      }
      const { job } = await ask<{ job: number }>('upscale.start', { clip, ...how });
      jobBegan();
      const done = await enlarged(job);
      await refresh();
      return done;
    }
    case 'restore_editable': {
      const request = { clip: clipOf(args), anyway: args.discard_changes === true };
      const { result } = await ask<{ result: { changed?: boolean } }>('clip.restore', request);
      await refresh();
      if (result.changed)
        throw Error(
          'The clip was changed since. Ask the user, then call again with discard_changes.'
        );
      return result;
    }
    case 'look_at_edit': {
      if (typeof args.time !== 'number' || !(args.time >= 0)) throw Error('time is required.');
      const { url } = await ask<{ url: string }>('still', { seconds: args.time });
      return { time: args.time, picture: url };
    }
    default:
      return undefined;
  }
}
