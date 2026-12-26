// What can be done with the picked take, setup and line.
import type { BinItem } from './engine-types';
import type { Doc, Line, Take, Slate } from './pro-script-model';

import { createPortal } from 'react-dom';
import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { filesOf } from './pro-tree';
import { useEngine } from './engine';
import { useLabels } from './pro-labels';
import { clean } from './pro-commands';
import { moveEnd } from './pro-script-does';
import { follow } from './pro-bin-marquee';
import { Pick, Entry, Group, perform } from './pro-fields';

const useFiles = () => {
  const { project } = useEngine();
  return filesOf((project?.root.children ?? []) as BinItem[]);
};
/** Colours a take, a line of it or a setup can have. */
export function useColourChoices() {
  const { names } = useLabels();
  return ['Default', 'White', 'Gray', ...names] as (string | [string, string])[];
}

export function AddTake({
  item,
  slates,
  range,
}: {
  item: number;
  slates: Slate[];
  range?: { startLine: number; endLine: number };
}) {
  const files = useFiles();
  const [source, setSource] = useState('');
  const [slate, setSlate] = useState('');
  const [name, setName] = useState('');
  const chosen = files.find((f) => String(f.item) === source);
  const add = async () => {
    const id =
      slate === 'new'
        ? (await perform<{ slate: number }>('script.addSlate', { item, name: name.trim() }))?.slate
        : Number(slate) || undefined;
    if (slate === 'new' && id === undefined) return;
    await perform('script.addTake', {
      item,
      source: chosen!.item,
      ...range,
      ...(id === undefined ? {} : { slate: id }),
    });
  };
  return (
    <Group title="Add a take">
      <Pick
        label="Clip"
        value={chosen ? source : ''}
        choices={files.map((f) => [String(f.item), f.name])}
        onChange={setSource}
      />
      <Pick
        label="Setup"
        value={slate}
        choices={[
          ['', 'Named after the clip'],
          ['new', 'New setup'],
          ...slates.map((s): [string, string] => [String(s.id), s.name]),
        ]}
        onChange={setSlate}
      />
      {slate === 'new' && (
        <TextField
          size="small"
          label="Setup name, such as 12A"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      )}
      <Button
        variant="outlined"
        disabled={!chosen || !range || (slate === 'new' && !name.trim())}
        onClick={() => void add()}
      >
        Add take to the selected lines
      </Button>
      {(!chosen || !range) && (
        <Typography variant="caption" color="text.secondary">
          Choose a clip and click the first line it covers, then Shift-click the last
        </Typography>
      )}
    </Group>
  );
}

function Rebind({ item, take }: { item: number; take: Take }) {
  const files = useFiles();
  const [source, setSource] = useState('');
  const [discard, setDiscard] = useState(false);
  const [all, setAll] = useState(false);
  const linked = files.some((f) => f.item === take.source);
  const chosen = files.find((f) => String(f.item) === source);
  const change = async () => {
    const done = await perform('script.rebindTake', {
      item,
      take: take.id,
      source: chosen!.item,
      discardMarks: discard,
      allMatching: all,
    });
    if (done !== undefined) setSource('');
  };
  return (
    <Stack spacing={0.5}>
      {!linked && (
        <Typography variant="caption" color="warning.main">
          The clip of this take is gone. Choose another one.
        </Typography>
      )}
      <Pick
        label="Linked clip"
        value={chosen ? source : linked ? String(take.source) : ''}
        choices={files.map((f) => [String(f.item), f.name])}
        onChange={setSource}
      />
      {chosen && (
        <>
          <FormControlLabel
            label="Clear its marks (needed for different footage)"
            control={<Switch checked={discard} onChange={(e) => setDiscard(e.target.checked)} />}
          />
          <FormControlLabel
            label="Change every take that used the same clip, in all scripts"
            control={<Switch checked={all} onChange={(e) => setAll(e.target.checked)} />}
          />
          <Button size="small" variant="outlined" onClick={() => void change()}>
            Change the clip
          </Button>
        </>
      )}
    </Stack>
  );
}

export function TakeTools({
  item,
  take,
  slate,
  markable,
  marked,
  range,
  picked,
  does,
}: {
  item: number;
  take: Take;
  slate: Slate;
  /** A selected line lies in this take. */
  markable: boolean;
  /** The id of the mark on the selected line. */
  marked?: number;
  range?: { startLine: number; endLine: number };
  picked: number[];
  does: {
    cue: () => void;
    playInEdit: () => void;
    addMark: () => void;
    remarkTime: (mark: number) => void;
    usePicture: () => void;
    offscreen: () => void;
    colourLines: (colour: string) => void;
    deleteTake: () => void;
  };
}) {
  const choices = useColourChoices();
  const id = { item, take: take.id };
  const place = slate.takes.findIndex((t) => t.id === take.id);
  return (
    <Group title={`${slate.name}, ${clean(take.source_name)}`}>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button size="small" variant="outlined" onClick={does.cue}>
          Cue in Source
        </Button>
        <Button size="small" variant="outlined" onClick={does.playInEdit}>
          Play in edit
        </Button>
        <Button size="small" disabled={!markable} onClick={does.addMark}>
          Mark line
        </Button>
        <Button
          size="small"
          disabled={marked === undefined}
          onClick={() => does.remarkTime(marked!)}
        >
          Set mark time again
        </Button>
        <Button
          size="small"
          disabled={marked === undefined}
          onClick={() => void perform('script.deleteMark', { ...id, mark: marked })}
        >
          Remove mark
        </Button>
        <Button size="small" onClick={does.usePicture}>
          Use as picture
        </Button>
        <Button
          size="small"
          disabled={!range}
          onClick={() => void perform('script.setCoverage', { ...id, ...range })}
        >
          Cover selected lines
        </Button>
        <Button size="small" disabled={!markable} onClick={does.offscreen}>
          Toggle offscreen
        </Button>
        <Button
          size="small"
          disabled={place === 0}
          onClick={() => void perform('script.moveTake', { ...id, direction: -1 })}
        >
          Move left
        </Button>
        <Button
          size="small"
          disabled={place === slate.takes.length - 1}
          onClick={() => void perform('script.moveTake', { ...id, direction: 1 })}
        >
          Move right
        </Button>
      </Stack>
      <Pick
        label="Colour of the whole take"
        value={take.color}
        choices={choices}
        onChange={(color) => void perform('script.setTakeStyle', { ...id, color })}
      />
      <Pick
        label="Colour of the selected lines"
        disabled={!markable}
        value=""
        choices={[['take', 'Same as the take'], ...choices]}
        onChange={does.colourLines}
      />
      {!picked.length && (
        <Typography variant="caption" color="text.secondary">
          Select lines of this take to mark them or colour them
        </Typography>
      )}
      <Rebind key={take.id} item={item} take={take} />
      <Box>
        <Button size="small" color="error" onClick={does.deleteTake}>
          Delete take
        </Button>
      </Box>
    </Group>
  );
}

export function SetupTools({
  item,
  slate,
  onDelete,
}: {
  item: number;
  slate: Slate;
  onDelete: () => void;
}) {
  const choices = useColourChoices();
  return (
    <Group title={`Setup ${slate.name}`}>
      <Pick
        label="Outline colour"
        value={slate.outline_color ?? 'Default'}
        choices={choices}
        onChange={(color) =>
          void perform('script.setTreeOutlineColor', { item, slate: slate.id, color })
        }
      />
      <Box>
        <Button size="small" color="error" onClick={onDelete}>
          Delete setup
        </Button>
      </Box>
    </Group>
  );
}

export function LineTools({ item, line }: { item: number; line: Line }) {
  const label = (change: Record<string, unknown>) =>
    void perform('script.setLabel', { item, line: line.id, ...change });
  return (
    <Group title="Selected line">
      <Entry
        multiline
        label="Line text"
        value={line.text}
        onCommit={(text) => void perform('script.editLine', { item, line: line.id, text })}
      />
      <Stack direction="row" spacing={1}>
        <Entry
          label="Scene"
          value={line.scene ?? ''}
          onCommit={(v) => label({ scene: v || null })}
        />
        <Entry label="Page" value={line.page ?? ''} onCommit={(v) => label({ page: v || null })} />
      </Stack>
      <Stack direction="row" gap={1}>
        <Button
          size="small"
          onClick={() => void perform('script.insertLine', { item, after: line.id, text: '' })}
        >
          Insert line below
        </Button>
        <Button
          size="small"
          color="error"
          onClick={() => void perform('script.deleteLine', { item, line: line.id })}
        >
          Delete line
        </Button>
      </Stack>
    </Group>
  );
}

type Way = 'start' | 'end';
type End = { take: number; end: Way; row: number; left: number; top: number };
type Draft = { take: number; end: Way; left: number; to: number };
/** Height of a grip, in pixels. */
const GRIP = 8;

/** Where both ends of every coverage line are on the page. */
function endsIn(content: HTMLElement, doc: Doc): End[] {
  return doc.slates
    .flatMap((slate) => slate.takes)
    .flatMap((take) => {
      const rows = content.querySelectorAll<HTMLElement>(`[data-cover^="${take.id}:"]`);
      if (!rows.length) return [];
      return (['start', 'end'] as const).map((end) => {
        const el = rows[end === 'start' ? 0 : rows.length - 1];
        const low = end === 'end' ? el.offsetHeight - GRIP : 0;
        const row = Number(el.dataset.cover!.split(':')[1]);
        return { take: take.id, end, row, left: el.offsetLeft, top: el.offsetTop + low };
      });
    });
}

/**
 * Grips at both ends of every coverage line, to drag or to move with Up and Down. They are drawn
 * into the page itself, and placed where the lines are found.
 */
export function CoverEnds({ item, doc }: { item: number; doc: Doc }) {
  const [holder, setHolder] = useState<HTMLSpanElement | null>(null);
  const [page, setPage] = useState<HTMLElement>();
  const [ends, setEnds] = useState<End[]>([]);
  const [draft, setDraft] = useState<Draft>();

  useEffect(() => {
    const content = holder?.parentElement?.querySelector('ol')?.parentElement;
    if (!content) return undefined;
    setPage(content);
    const measure = () => {
      const found = endsIn(content, doc);
      setEnds((old) => (JSON.stringify(old) === JSON.stringify(found) ? old : found));
    };
    measure();
    const watch = new MutationObserver(measure);
    watch.observe(content, { childList: true, subtree: true, attributes: true });
    return () => watch.disconnect();
  }, [holder, doc]);

  const rows = () => [...(page?.querySelectorAll<HTMLElement>('[data-line]') ?? [])];
  /** The row at a height of the window. */
  const rowAt = (y: number) => {
    const all = rows();
    const found = all.findIndex((el) => y < el.getBoundingClientRect().bottom);
    return found < 0 ? all.length - 1 : found;
  };
  const takeOf = (id?: number) => doc.slates.flatMap((s) => s.takes).find((t) => t.id === id);
  const rangeOf = (next: Draft | undefined) => {
    const take = takeOf(next?.take);
    return next && take && moveEnd(doc.lines, take, next.end, next.to);
  };
  /** One change, however far the end was taken. */
  const commit = (next: Draft | undefined) => {
    setDraft(undefined);
    const range = rangeOf(next);
    if (range) void perform('script.setCoverage', { item, take: next!.take, ...range });
  };
  const name = (id: number) => {
    const slate = doc.slates.find((s) => s.takes.some((t) => t.id === id));
    return slate ? `${slate.name} take ${slate.takes.findIndex((t) => t.id === id) + 1}` : '';
  };

  /** Where the take would reach if it were left here. */
  const preview = () => {
    const range = rangeOf(draft);
    if (!draft || !range) return null;
    const all = rows();
    const at = (id: number) => all[doc.lines.findIndex((l) => l.id === id)];
    const [a, b] = [at(range.startLine), at(range.endLine)];
    if (!a || !b) return null;
    return (
      <Box
        sx={{
          position: 'absolute',
          zIndex: 4,
          width: 14,
          border: '1px dashed',
          borderColor: 'primary.main',
          pointerEvents: 'none',
        }}
        style={{
          left: draft.left,
          top: a.offsetTop,
          height: b.offsetTop + b.offsetHeight - a.offsetTop,
        }}
      />
    );
  };

  const grip = (end: End) => {
    const at = { take: end.take, end: end.end, left: end.left };
    const which = end.end === 'start' ? 'First' : 'Last';
    return (
      <ButtonBase
        key={`${end.take}:${end.end}`}
        aria-label={`${which} line of ${name(end.take)}, line ${end.row + 1}. Up and Down change it`}
        title="Drag to change the lines this take covers"
        onPointerDown={(e) => {
          if (e.button) return;
          e.preventDefault();
          e.currentTarget.focus();
          const y = e.clientY;
          follow(
            e,
            (by) => setDraft({ ...at, to: rowAt(y + by.y) }),
            (by) => commit({ ...at, to: rowAt(y + by.y) }),
            () => setDraft(undefined)
          );
        }}
        onKeyDown={(e) => {
          const up = e.key === 'ArrowUp';
          if (e.key === 'Escape' && draft) setDraft(undefined);
          else if (up || e.key === 'ArrowDown') {
            const to = (draft?.to ?? end.row) + (up ? -1 : 1);
            setDraft({ ...at, to: Math.min(doc.lines.length - 1, Math.max(0, to)) });
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onKeyUp={(e) => e.key.startsWith('Arrow') && commit(draft)}
        onBlur={() => commit(draft)}
        sx={{
          position: 'absolute',
          zIndex: 4,
          width: 14,
          height: GRIP,
          cursor: 'ns-resize',
          touchAction: 'none',
          '&:hover, &:focus-visible': { bgcolor: 'primary.main', opacity: 0.6 },
        }}
        style={{ left: end.left, top: end.top }}
      />
    );
  };

  return (
    <span ref={setHolder} hidden>
      {page &&
        createPortal(
          <>
            {ends.map(grip)}
            {preview()}
          </>,
          page
        )}
    </span>
  );
}
