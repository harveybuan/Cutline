// What the page's pictures, coverage lines and marks do, and a clip dropped on it.
import type { Doc, Take } from './pro-script-model';
import type { SetupDoes } from './pro-script-setup';
import type { Picked, Dropped } from './pro-script-page';

import { query, notify } from './engine';
import { perform } from './pro-fields';
import { ticks } from './engine-types';
import { span, covers } from './pro-script-model';
import { heard, focusSource } from './pro-script-source';

export function scriptDoes({
  item,
  doc,
  picked,
  setPicked,
  lines,
  shownIn,
  setShownIn,
  select,
  files,
  wrap,
  stop,
  onCue,
}: {
  item: number | undefined;
  doc: Doc | undefined;
  picked: Picked;
  setPicked: (change: (old: Picked) => Picked) => void;
  /** The selected lines that are still in the script. */
  lines: number[];
  shownIn: Record<number, number>;
  setShownIn: (change: (old: Record<number, number>) => Record<number, number>) => void;
  select: (line: number, extend: boolean) => void;
  files: { item: number }[];
  /** Width of the text column, in hundredths of the panel. */
  wrap: number;
  /** End a Play or Record run. */
  stop: () => void;
  onCue: () => void;
}) {
  const slates = doc?.slates ?? [];
  const takes = slates.flatMap((slate) => slate.takes.map((take) => ({ slate, take })));
  /** The moment of a take that is heard or shown in Source, in ticks. */
  const moment = async (take: Take) => {
    const source = await query<{ item: number | null; playhead: number }>('source.inspect').catch(
      () => undefined
    );
    if (source?.item !== take.source) return undefined;
    const at = heard();
    return at === null ? source.playhead : ticks(at);
  };
  const cueLine = async (take: number, line: number) => {
    stop();
    const found = await perform<{ time: number }>('script.cueLine', { item, take, line });
    if (found) onCue();
    return found;
  };
  /** Add the mark of a line, or set its time again. */
  const markLine = async (id: number, line: number) => {
    const take = takes.find((t) => t.take.id === id)?.take;
    if (!take || !covers(doc!.lines, take).includes(line)) return;
    const time = await moment(take);
    if (time === undefined) {
      await cueLine(id, line);
      notify('The take is now in Source. Find the moment, then mark the line');
      return;
    }
    const mark = take.marks?.find((m) => m.line === line);
    await perform(mark ? 'script.setMarkTime' : 'script.addMark', {
      item,
      take: id,
      ...(mark ? { mark: mark.id } : { line }),
      sourceTime: time,
    });
  };
  const setPicture = (take: number, time: number) =>
    void perform('script.setThumbnailTime', { item, take, time: Math.round(time) });

  const does: SetupDoes = {
    pickSetup: (slate) => {
      const found = slates.find((s) => s.id === slate);
      const take = found?.takes.find((t) => t.id === shownIn[slate]) ?? found?.takes[0];
      setPicked((old) => ({
        ...old,
        slate,
        mark: undefined,
        take: found?.takes.some((t) => t.id === old.take) ? old.take : take?.id,
      }));
    },
    pickTake: (slate, take, line, extend) => {
      if (line !== undefined) select(line, Boolean(extend) && picked.take === take);
      setShownIn((old) => ({ ...old, [slate]: take }));
      setPicked((old) => ({ ...old, slate, take, mark: undefined }));
    },
    cueLine: (take, line) => void cueLine(take, line),
    markLine: (take, line) => void markLine(take, line),
    cueMark: (take, mark, focus) => {
      const slate = takes.find((t) => t.take.id === take);
      const line = slate?.take.marks?.find((m) => m.id === mark)?.line;
      if (line !== undefined) select(line, false);
      setPicked((old) => ({ ...old, take, slate: slate?.slate.id, mark }));
      stop();
      void perform('script.cueMark', { item, take, mark, focus }).then((found) => {
        if (found === undefined) return;
        onCue();
        if (focus) void focusSource();
      });
    },
    moveMark: (take, mark, line) => void perform('script.moveMark', { item, take, mark, line }),
    deleteMark: (take, mark) => void perform('script.deleteMark', { item, take, mark }),
    cuePicture: (source, time) =>
      void (async () => {
        stop();
        if ((await perform('source.open', { item: source })) === undefined) return;
        await perform('source.setPlayhead', { time });
        onCue();
        await focusSource();
      })(),
    setPicture,
    moveSetup: (slate, row, x, together) => {
      const found = slates.find((s) => s.id === slate);
      if (!found || !doc) return;
      const at = (id?: number) => doc.lines.findIndex((l) => l.id === id);
      const starts = found.takes.map((t) => at(t.start_line)).filter((n) => n >= 0);
      const from =
        at(found.thumbnail_line) >= 0 ? at(found.thumbnail_line) : Math.min(...starts, row);
      void perform(
        together ? 'script.shiftSlate' : 'script.moveThumbnail',
        together
          ? { item, slate, delta: row - from, x }
          : { item, slate, line: doc.lines[row].id, x }
      );
    },
    moveTake: (take, to) => void perform('script.moveTake', { item, take, ...to }),
    deleteTake: (take) => void perform('script.deleteTake', { item, take }),
    deleteSlate: (slate) => void perform('script.deleteSlate', { item, slate }),
  };

  const drop = ({ source, setup: on, line, x }: Dropped) => {
    if (!doc || line === undefined) return;
    const range = span(doc.lines, lines);
    if (on !== undefined) {
      const slate = slates.find((s) => s.id === on);
      const shown = slate?.takes.find((t) => t.id === picked.take) ?? slate?.takes[0];
      if (shown && !files.some((f) => f.item === shown.source)) {
        void perform('script.rebindTake', { item, take: shown.id, source });
        return;
      }
      const last = slate?.takes[slate.takes.length - 1];
      void perform('script.addTake', {
        item,
        slate: on,
        source,
        ...(range ?? { startLine: last?.start_line ?? line, endLine: last?.end_line ?? line }),
      });
      return;
    }
    void perform('script.addTake', {
      item,
      source,
      ...(range ?? { startLine: line, endLine: line }),
      // Over the words the setup takes the next free column instead.
      ...(x * 100 > wrap ? { x } : {}),
    });
  };

  return { moment, cueLine, markLine, does, drop };
}

/** What a take covers once one end is put on the row at `to`. Nothing when that changes nothing. */
export function moveEnd(
  lines: { id: number }[],
  take: { start_line: number; end_line: number },
  end: 'start' | 'end',
  to: number
) {
  const at = (id: number) => lines.findIndex((l) => l.id === id);
  const [a, b] = [at(take.start_line), at(take.end_line)];
  if (a < 0 || b < 0) return undefined;
  const [first, last] = [Math.min(a, b), Math.max(a, b)];
  const row = Math.min(lines.length - 1, Math.max(0, to));
  // One end never passes the other.
  const next = end === 'start' ? [Math.min(row, last), last] : [first, Math.max(row, first)];
  if (next[0] === first && next[1] === last) return undefined;
  return { startLine: lines[next[0]].id, endLine: lines[next[1]].id };
}

/** Where on the page a menu was asked for. Places count as they are drawn. */
export type Hit = { slate?: number; take?: number; number?: number; mark?: number; row?: number };
export type MenuTarget =
  | { kind: 'setup'; slate: number }
  | { kind: 'take'; slate: number; take: number }
  | { kind: 'mark'; slate: number; take: number; mark: number }
  | { kind: 'cover'; slate: number; take: number; line: number };

export function menuTarget(doc: Doc, hit: Hit): MenuTarget | undefined {
  if (hit.take === undefined) {
    const slate = doc.slates.find((s) => s.id === hit.slate);
    if (!slate) return undefined;
    if (hit.number === undefined) return { kind: 'setup', slate: slate.id };
    const take = slate.takes.filter((t) => covers(doc.lines, t).length)[hit.number];
    return take && { kind: 'take', slate: slate.id, take: take.id };
  }
  const slate = doc.slates.find((s) => s.takes.some((t) => t.id === hit.take));
  const take = slate?.takes.find((t) => t.id === hit.take);
  if (!slate || !take) return undefined;
  const found = { slate: slate.id, take: take.id };
  if (hit.mark !== undefined) {
    const shown = covers(doc.lines, take);
    const mark = take.marks?.filter((m) => shown.includes(m.line))[hit.mark];
    return mark && { kind: 'mark', ...found, mark: mark.id };
  }
  const line = doc.lines[hit.row ?? -1]?.id;
  return line === undefined ? undefined : { kind: 'cover', ...found, line };
}

/** What of a setup lies at an element of the page, by the order things are drawn in. */
export function hitAt(from: Element): Hit | undefined {
  const parts = (el: HTMLElement) => el.dataset.cover!.split(':').map(Number);
  const cover = from.closest<HTMLElement>('[data-cover]');
  if (cover) return { take: parts(cover)[0], row: parts(cover)[1] };
  const setup = from.closest<HTMLElement>('[data-setup]');
  const button = from.closest('button');
  if (!setup || !button) return undefined;
  const group = button.closest('[role=group]');
  if (group) {
    const line = group.querySelector<HTMLElement>('[data-cover]');
    const mark = [...group.querySelectorAll('button[data-mark]')].indexOf(button);
    return line && mark >= 0 ? { take: parts(line)[0], mark } : undefined;
  }
  const slate = Number(setup.dataset.setup);
  if (button.hasAttribute('data-picture')) return { slate };
  const numbers = [...setup.querySelectorAll('button[draggable=true]')];
  const number = numbers.filter((b) => !b.closest('[role=group]')).indexOf(button);
  return number < 0 ? undefined : { slate, number };
}

/** A script to practise with, in our own words. `take` is the first and last row of its take. */
export const EXAMPLE = {
  name: 'Example script',
  text: [
    // Room above the words for the pictures of setups.
    ...Array<string>(5).fill(''),
    'YOU: What is this panel for?',
    'PANEL: Lining a script, so you can see which takes cover which words.',
    'YOU: What is a take?',
    'PANEL: One go at filming some of these lines.',
    'YOU: And the upright line beside the words?',
    'PANEL: That is what the take covers. Drag either end to change it.',
    'YOU: How do I find the moment a line is spoken?',
    'PANEL: Press Record marks and click each line as you hear it.',
    'YOU: Then what?',
    'PANEL: Double-click a mark and you hear that reading again.',
  ].join('\n'),
  take: [7, 10] as const,
};
/** The clip the example's take uses. */
export const videoFile = <T extends { type: string }>(files: T[]) =>
  files.find((f) => f.type === 'Movie');
