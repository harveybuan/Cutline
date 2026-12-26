// The free view of a bin: cards that stay where they are put, stacks and saved arrangements.
import type { BinEntry } from './pro-bin-picture';
import type { PanelView } from './pro-bin-model';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { seconds } from './engine-types';
import { Sheet } from '../studio/studio-controls';
import { useQuery, perform } from './pro-fields';
import { formatTime } from '../editor/editor-timeline';
import { BinPicture } from './pro-bin-picture';
import { NameField } from './pro-bin-entry';
import { framed, cardHeight } from './pro-bin-model';
import { follow, useMarquee } from './pro-bin-marquee';

type Card = {
  item: number;
  x: number;
  y: number;
  size: number;
  stack: number | null;
  placed: boolean;
};
type Point = { x: number; y: number };

export function FreeformView({
  bin,
  entries,
  view,
  selected,
  renaming,
  renamed,
  clicked,
  onSelect,
  onOpen,
  onMenu,
}: {
  bin?: number;
  entries: BinEntry[];
  view: PanelView;
  selected: number[];
  renaming?: number;
  renamed: (entry: BinEntry, name: string | undefined, byKey: boolean) => void;
  clicked: (item: number, extend: boolean) => void;
  onSelect: (items: number[]) => void;
  onOpen: (entry: BinEntry) => void;
  onMenu: (entry: BinEntry, x: number, y: number) => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [again, setAgain] = useState(0);
  const [held, setHeld] = useState<Point>();
  const [tools, setTools] = useState<{ x: number; y: number }>();
  const [naming, setNaming] = useState<string>();
  const place = bin === undefined ? {} : { bin };
  const layout = useQuery<{ cards: Card[] }>(
    'project.freeform.layout',
    { ...place, width: Math.round(width) },
    again
  );
  const kept = useQuery<{ arrangements: (string | { name: string })[] }>(
    'project.freeform.arrangements',
    place,
    again
  );
  useEffect(() => {
    const box = canvas.current;
    if (!box) return undefined;
    const watch = new ResizeObserver(() => setWidth(box.clientWidth));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  useEffect(() => setHeld(undefined), [layout]);

  const cards = (layout?.cards ?? []).filter((c) => entries.some((e) => e.item === c.item));
  const names = (kept?.arrangements ?? []).map((a) => (typeof a === 'string' ? a : a.name));
  const change = async (command: string, input: Record<string, unknown>) => {
    setTools(undefined);
    const done = await perform(command, { ...input, width: Math.round(width) });
    setAgain((n) => n + 1);
    if (done === undefined) setHeld(undefined);
  };
  const moving = selected.filter((id) => cards.some((c) => c.item === id));
  const shift = (items: number[], by: Point) =>
    change('project.freeform.move', {
      positions: Object.fromEntries(
        cards
          // Cards nobody has placed yet would flow around the moved one, so they are placed as seen.
          .filter((c) => items.includes(c.item) || !c.placed)
          .map((c) => {
            const { x, y } = items.includes(c.item) ? by : { x: 0, y: 0 };
            return [c.item, [Math.max(0, c.x + x), Math.max(0, c.y + y)]];
          })
      ),
    });

  const marquee = useMarquee((from, to) => onSelect(framed(cards, from, to).map((c) => c.item)));

  const { showNames, showDurations } = view.freeform;
  const most = (pick: (c: Card) => number) => Math.max(0, ...cards.map(pick));
  return (
    <Box
      ref={canvas}
      role="listbox"
      aria-label="Files, placed freely"
      aria-multiselectable
      data-files
      tabIndex={-1}
      onPointerDown={(event) => {
        const from = event.target as HTMLElement;
        if (event.button === 0 && !from.closest('[role=option],button')) marquee.start(event);
      }}
      onContextMenu={(event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        setTools({ x: event.clientX, y: event.clientY });
      }}
      sx={{ flex: 1, minHeight: 0, overflow: 'auto', position: 'relative', outline: 'none' }}
    >
      <Box
        sx={{ position: 'absolute', pointerEvents: 'none' }}
        style={{ width: most((c) => c.x + c.size) + 12, height: most((c) => c.y + c.size) + 12 }}
      />
      {cards.map((card) => {
        const entry = entries.find((e) => e.item === card.item)!;
        const chosen = selected.includes(card.item);
        const by = chosen && held ? held : { x: 0, y: 0 };
        return (
          <Box
            key={card.item}
            role="option"
            data-entry={card.item}
            tabIndex={0}
            aria-selected={chosen}
            aria-label={entry.name + (card.stack === null ? '' : ', in a stack')}
            title="Option with the arrows moves it"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.focus();
              clicked(card.item, event.shiftKey);
              const items = event.metaKey
                ? chosen
                  ? selected.filter((id) => id !== card.item)
                  : [...selected, card.item]
                : chosen
                  ? selected
                  : [card.item];
              onSelect(items);
              follow(
                event,
                setHeld,
                (at) => {
                  if (Math.hypot(at.x, at.y) > 3) void shift(items, at);
                  else setHeld(undefined);
                },
                () => setHeld(undefined)
              );
            }}
            onDoubleClick={() => onOpen(entry)}
            onContextMenu={(event) => {
              event.preventDefault();
              onMenu(entry, event.clientX, event.clientY);
            }}
            onKeyDown={(event) => {
              if ((event.target as HTMLElement).closest('input')) return;
              const step = view.freeform.grid || 20;
              // Plain arrows choose a card; with Option they move it.
              const by_ = event.altKey
                ? {
                    ArrowLeft: { x: -step, y: 0 },
                    ArrowRight: { x: step, y: 0 },
                    ArrowUp: { x: 0, y: -step },
                    ArrowDown: { x: 0, y: step },
                  }[event.key]
                : undefined;
              if (event.key === ' ') onSelect([card.item]);
              else if (by_) void shift(chosen ? moving : [card.item], by_);
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
            sx={{
              position: 'absolute',
              borderRadius: 1,
              overflow: 'hidden',
              cursor: 'grab',
              bgcolor: 'background.default',
              border: '1px solid',
              borderColor: chosen ? 'primary.main' : 'divider',
              boxShadow: card.stack === null ? 'none' : '3px 3px 0 rgba(128,128,128,.5)',
            }}
            style={{
              left: card.x + by.x,
              top: card.y + by.y,
              width: card.size,
              height: cardHeight(card.size),
            }}
          >
            <Box sx={{ display: 'grid', placeItems: 'center', aspectRatio: '16 / 9' }}>
              <BinPicture entry={entry} scrub={view.hoverScrub} />
            </Box>
            {renaming === card.item ? (
              <NameField name={entry.name} done={(name, byKey) => renamed(entry, name, byKey)} />
            ) : (
              showNames && (
                <Typography translate="no" noWrap sx={{ px: 0.5, fontSize: 11 }}>
                  {entry.name}
                </Typography>
              )
            )}
            {showDurations && entry.duration > 0 && (
              <Typography noWrap color="text.secondary" sx={{ px: 0.5, fontSize: 10 }}>
                {formatTime(seconds(entry.duration))}
              </Typography>
            )}
          </Box>
        );
      })}
      {marquee.drawn}
      <Button
        size="small"
        color="inherit"
        aria-haspopup="menu"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setTools({ x: box.left, y: box.bottom });
        }}
        sx={{ position: 'sticky', left: 4, top: 0, bgcolor: 'background.paper' }}
      >
        Arrange
      </Button>
      {tools && (
        <Menu
          open
          onClose={() => setTools(undefined)}
          anchorReference="anchorPosition"
          anchorPosition={{ top: tools.y, left: tools.x }}
        >
          {(
            [
              ['Align to the grid', 'project.freeform.alignToGrid', place, !cards.length],
              ['Put back in rows', 'project.freeform.reset', place, !cards.length],
              ['Stack', 'project.freeform.stack', { items: moving }, moving.length < 2],
              ['Unstack', 'project.freeform.unstack', { items: moving }, !moving.length],
              ['Larger', 'project.freeform.resize', { items: moving, step: 1 }, !moving.length],
              ['Smaller', 'project.freeform.resize', { items: moving, step: -1 }, !moving.length],
            ] as const
          ).map(([name, command, input, off]) => (
            <MenuItem
              translate="no"
              dense
              key={name}
              disabled={off}
              onClick={() => void change(command, { ...input })}
            >
              {name}
            </MenuItem>
          ))}
          {(
            [
              ['showNames', 'Names'],
              ['showDurations', 'Lengths'],
              ['snap', 'Snap to the grid'],
            ] as const
          ).map(([key, name]) => (
            <MenuItem
              dense
              key={key}
              selected={view.freeform[key]}
              onClick={() =>
                void change('project.freeform.options', { [key]: !view.freeform[key] })
              }
            >
              {name}: {view.freeform[key] ? 'on' : 'off'}
            </MenuItem>
          ))}
          <Divider />
          <MenuItem
            dense
            onClick={() => {
              setTools(undefined);
              setNaming('');
            }}
          >
            Save this arrangement…
          </MenuItem>
          {names.flatMap((name) => [
            <MenuItem
              dense
              key={name}
              onClick={() => void change('project.freeform.restoreArrangement', { name, ...place })}
            >
              Bring back “{name}”
            </MenuItem>,
            <MenuItem
              dense
              key={'x' + name}
              onClick={() => void change('project.freeform.deleteArrangement', { name, ...place })}
            >
              Forget “{name}”
            </MenuItem>,
          ])}
        </Menu>
      )}
      {naming !== undefined && (
        <Sheet title="Save arrangement" close={() => setNaming(undefined)}>
          <Stack
            component="form"
            spacing={2}
            onSubmit={(event) => {
              event.preventDefault();
              if (!naming.trim()) return;
              void change('project.freeform.saveArrangement', { name: naming.trim(), ...place });
              setNaming(undefined);
            }}
          >
            <TextField
              autoFocus
              size="small"
              label="Name"
              value={naming}
              onChange={(event) => setNaming(event.target.value)}
            />
            <Button type="submit" variant="contained" disabled={!naming.trim()}>
              Save
            </Button>
          </Stack>
        </Sheet>
      )}
    </Box>
  );
}
