// The page: rows of text down the left and each setup standing beside the lines it covers.
import type { Doc } from './pro-script-model';
import type { Hit } from './pro-script-search';
import type { Row } from './pro-script-layout';
import type { Typing } from './pro-script-row';
import type { SetupDoes } from './pro-script-setup';
import type { Logged } from './pro-script-hooks';
import type { Settings } from './pro-script-settings';

import { useRef, useState, useEffect, useLayoutEffect } from 'react';

import Box from '@mui/material/Box';

import { ScriptRow } from './pro-script-row';
import { Setup, MARK } from './pro-script-setup';
import { draggedItem } from './pro-script-model';
import { rowAt, share, layout } from './pro-script-layout';

const ITEM = 'application/x-cutline-item';

export type Picked = {
  take?: number;
  mark?: number;
  slate?: number;
  lines: number[];
};
export type Dropped = { source: number; setup?: number; line?: number; x: number };

export function ScriptPage({
  doc,
  settings,
  picked,
  shownIn,
  hits,
  current,
  reveal,
  edit,
  editing,
  typing,
  recording,
  logged,
  colour,
  does,
  onPick,
  onEdit,
  onDrop,
}: {
  doc: Doc;
  settings: Settings;
  picked: Picked;
  /** The take each setup's picture last showed, by setup. */
  shownIn: Record<number, number>;
  hits: Hit[];
  current?: Hit;
  /** A row to bring into view; a new object each time. */
  reveal?: { line: number };
  edit: boolean;
  editing?: { line: number; caret: number };
  typing: Typing;
  recording?: number;
  logged: Map<number, Logged>;
  colour: (name: string) => string;
  does: SetupDoes;
  onPick: (line: number, extend: boolean) => void;
  onEdit: (line: number) => void;
  onDrop: (dropped: Dropped) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [width, setWidth] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [scroll, setScroll] = useState(0);
  const textRight =
    settings.leftMargin + (Math.max(0, width - settings.leftMargin) * settings.wrap) / 100;

  const measure = () => {
    const found = [...(list.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])].map(
      (el) => ({ id: Number(el.dataset.line), top: el.offsetTop, height: el.offsetHeight })
    );
    setRows((old) => (JSON.stringify(old) === JSON.stringify(found) ? old : found));
    setWidth(scroller.current?.clientWidth ?? 0);
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const watch = new ResizeObserver(measure);
    if (scroller.current) watch.observe(scroller.current);
    if (list.current) watch.observe(list.current);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (reveal)
      list.current
        ?.querySelector(`[data-line="${reveal.line}"]`)
        ?.scrollIntoView({ block: 'center' });
  }, [reveal]);

  const sizes = {
    width,
    textRight,
    pictureWidth: settings.pictureWidth,
    lineWidth: settings.lineWidth,
    lineDistance: settings.lineDistance,
  };
  // Rows and document can differ for one draw after a change; only known rows are placed.
  const known =
    rows.length === doc.lines.length && rows.every((r, at) => r.id === doc.lines[at].id);
  const placed = known ? layout(doc, rows, sizes) : undefined;

  const point = (e: { clientX: number; clientY: number }) => {
    const box = list.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  return (
    <Box
      ref={scroller}
      onScroll={(e) => settings.keepPictures && setScroll(e.currentTarget.scrollTop)}
      sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}
    >
      <Box
        onDragOver={(e) => {
          const types = e.dataTransfer.types;
          if (types.includes(ITEM) || types.includes(MARK)) e.preventDefault();
        }}
        onDrop={(e) => {
          const mark = e.dataTransfer.getData(MARK);
          const source = draggedItem(e.dataTransfer.getData(ITEM));
          if (!mark && source === undefined) return;
          e.preventDefault();
          const at = point(e);
          const row = rowAt(rows, at.y);
          const line = row === undefined ? undefined : rows[row].id;
          if (mark) {
            const data = JSON.parse(mark) as { take: number; mark: number };
            if (line !== undefined) does.moveMark(data.take, data.mark, line);
            return;
          }
          const setup = (e.target as HTMLElement).closest<HTMLElement>('[data-setup]');
          onDrop({
            source: source!,
            setup: setup ? Number(setup.dataset.setup) : undefined,
            line,
            x: share(at.x, width),
          });
        }}
        sx={{
          position: 'relative',
          width: placed?.width ?? 1,
          minHeight: 1,
          height: placed ? placed.height + 24 : 'auto',
        }}
      >
        <Box component="ol" ref={list} sx={{ m: 0, p: 0, listStyle: 'none', width: textRight }}>
          {doc.lines.map((line, index) => (
            <ScriptRow
              key={line.id}
              line={line}
              number={index + 1}
              settings={settings}
              width={textRight}
              picked={picked.lines.includes(line.id)}
              hits={hits.filter((h) => h.line === line.id)}
              current={current?.line === line.id ? current : undefined}
              editing={edit && editing?.line === line.id ? editing.caret : undefined}
              edit={edit}
              typing={typing}
              onPick={(id, extend) => {
                onPick(id, extend);
                // While timing, a click on the words marks them too.
                const take = doc.slates.flatMap((s) => s.takes).find((t) => t.id === recording);
                if (take) does.markLine(take.id, id);
              }}
              onEdit={onEdit}
            />
          ))}
        </Box>
        {placed?.setups.map((setup) => (
          <Setup
            key={setup.slate.id}
            placed={setup}
            rows={rows}
            sizes={sizes}
            scroll={settings.keepPictures ? scroll : undefined}
            shown={
              setup.slate.takes.find((t) => t.id === picked.take) ??
              setup.slate.takes.find((t) => t.id === shownIn[setup.slate.id]) ??
              setup.slate.takes[0]
            }
            picked={picked}
            recording={recording}
            logged={logged}
            colour={colour}
            does={does}
          />
        ))}
      </Box>
    </Box>
  );
}
