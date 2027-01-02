// The project's files and bins.
import type { DragEvent } from 'react';
import type { BinEntry } from './pro-bin-picture';
import type { Row, View, PanelView } from './pro-bin-model';
import type { Video } from './pro-youtube';

import { useRef, useState } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { Icon } from 'src/ui/icon';

import { touched } from './pro-bin-keys';
import { seconds } from './engine-types';
import { mediaExtensions } from './pro-forms';
import { BinViewMenu } from './pro-bin-menu';
import { exportBin } from './pro-export-run';
import { openScript } from './pro-script-hooks';
import { pickFiles, useEngine } from './engine';
import { useBinKeys } from './pro-bin-keyboard';
import { useQuery, perform } from './pro-fields';
import { FreeformView } from './pro-bin-freeform';
import { NAME, BinEntryRow } from './pro-bin-entry';
import { boxesIn, useMarquee } from './pro-bin-marquee';
import { useVideos, LinkOriginal } from './pro-youtube';
import { reveal, showProperties } from './pro-results';
import { Tool, PanelBar } from '../editor/editor-controls';
import { sequencesIn } from './pro-export-queue-view';
import { sorted, between, nextOrder } from './pro-bin-model';

type Entry = BinEntry;
type Status = { item: number; status: string; proxy: string | null };
const key = (entry: Entry) => entry.item ?? entry.id!;
const ITEM = 'application/x-cutline-item';

export function Bin() {
  const { state, project } = useEngine();
  const videos = useVideos();
  const [linking, setLinking] = useState<Video>();
  const status = useQuery<Status[]>('media.status', {}, state?.unreadable) ?? [];
  const prefs = useQuery<{ values: { media?: { enableProxies?: boolean } } }>('prefs.get');
  const [search, setSearch] = useState('');
  const [looked, setLooked] = useState(0);
  const panel = useQuery<PanelView>('project.view.get', {}, looked);
  const rows = useQuery<{ rows: Row[] }>('project.items', { recursive: true }, looked)?.rows;
  const mode: View = panel?.view.mode ?? 'icon';
  const grid = mode === 'icon';
  const columns = panel?.view.columns ?? [];
  const order = (mode === 'list' ? panel?.view.sort : panel?.view.iconSort) ?? {
    column: '',
    descending: false,
  };
  const [scrolled, setScrolled] = useState(0);
  const [path, setPath] = useState<number[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [renaming, setRenaming] = useState<number>();
  const [menu, setMenu] = useState<{ entry: Entry; x: number; y: number }>();
  const section = useRef<HTMLDivElement>(null);

  // Follow the path as far as the bins still exist.
  let here: Entry[] = (project?.root.children ?? []) as Entry[];
  const crumbs: Entry[] = [];
  for (const id of path) {
    const next = here.find((e) => e.id === id);
    if (!next?.children) break;
    crumbs.push(next);
    here = next.children as Entry[];
  }
  const all = (list: Entry[]): Entry[] =>
    list.flatMap((e) => [e, ...all((e.children ?? []) as Entry[])]);
  const cellsOf = new Map((rows ?? []).map((r) => [r.item ?? r.bin!, r.cells]));
  const cell = (entry: Entry, column: string) => cellsOf.get(key(entry))?.[column];
  const shown = sorted(
    search.trim()
      ? all(here).filter((e) => e.name.toLowerCase().includes(search.trim().toLowerCase()))
      : here,
    order,
    cell
  );
  const parent = crumbs.at(-1)?.id;
  const items = selected.filter((id) => all(here).some((e) => key(e) === id));
  const files = items.filter((id) => all(here).some((e) => e.item === id));
  const setView = async (command: string, input: Record<string, unknown>) => {
    await perform(command, input);
    setLooked((n) => n + 1);
  };
  const sortBy = (column: string) => {
    const next = nextOrder(order, column);
    void setView(
      ...((mode === 'list' ? ['project.sort', next] : ['project.view.set', { iconSort: next }]) as [
        string,
        Record<string, unknown>,
      ])
    );
  };
  const select = (next: number[]) => {
    setSelected(next);
    void perform('project.select', {
      items: next.filter((id) => all(here).some((e) => e.item === id)),
    });
  };
  const moveTo = (bin: number | null, moved: number[]) => {
    const wanted = moved.filter((id) => id !== bin);
    if (wanted.length) void perform('project.moveToBin', { items: wanted, bin });
  };
  /** Files and bins dropped on a bin, or on the way back up, move there. */
  const landing = (bin: number | null) => ({
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes(ITEM)) event.preventDefault();
    },
    onDrop: (event: DragEvent) => {
      const text = event.dataTransfer.getData(ITEM);
      if (!text) return;
      event.preventDefault();
      event.stopPropagation();
      const found = JSON.parse(text) as { item: number; items?: number[] };
      moveTo(bin, found.items ?? [found.item]);
    },
  });

  const open = (entry: Entry) => {
    if (entry.children) {
      setPath([...crumbs.map((c) => c.id!), entry.id!]);
      setSearch('');
    } else if (entry.type === 'Sequence') void perform('sequence.open', { item: entry.item });
    else if (entry.type === 'Script') openScript(state?.path, entry.item);
    else void perform('source.open', { item: entry.item });
  };
  const up = () => setPath(path.slice(0, crumbs.length - 1));
  const remove = (entries: number[]) => void perform('project.delete', { items: entries });

  const keys = useBinKeys({
    panel: section,
    free: mode === 'freeform',
    // The free view shows files only.
    shown: (mode === 'freeform' ? shown.filter((e) => !e.children) : shown).map(key),
    selected,
    inside: parent,
    select,
    open: (id) => open(shown.find((e) => key(e) === id)!),
    back: () => {
      up();
      setSelected([parent!]);
    },
    remove: (ids) => {
      setSelected([]);
      remove(ids);
    },
    rename: setRenaming,
  });
  const marquee = useMarquee((from, to) => {
    const box = section.current?.querySelector<HTMLElement>('[data-files]');
    if (box) select(touched(boxesIn(box), from, to));
  });

  const rename = (entry: Entry, name: string | undefined, byKey: boolean) => {
    setRenaming(undefined);
    if (byKey) keys.focusLater(key(entry));
    if (!name?.trim() || name === entry.name) return;
    if (entry.children) void perform('project.renameBin', { bin: entry.id, name });
    else void perform('clip.rename', { item: entry.item, name });
  };
  const importFiles = async () => {
    const paths = await pickFiles(mediaExtensions, true);
    if (paths.length) void perform('file.import', { paths, ...(parent && { bin: parent }) });
  };
  const relink = async (item: number) => {
    // A YouTube video needs its clips lined up with the new file.
    const video = videos.find((v) => v.item === item);
    if (video) {
      setLinking(video);
      return;
    }
    const [file] = await pickFiles(mediaExtensions);
    if (file) void perform('media.relink', { item, path: file });
  };
  const attach = async (item: number) => {
    const [file] = await pickFiles(mediaExtensions);
    if (file) void perform('media.attachProxies', { item, path: file });
  };

  /** What a menu acts on: everything selected, when the entry is part of it. */
  const chosen = () => {
    const id = key(menu!.entry);
    return items.includes(id) ? items : [id];
  };
  const bins = all((project?.root.children ?? []) as Entry[]).filter((e) => e.children);
  const actions = menu
    ? [
        {
          name:
            menu.entry.children || /Sequence|Script/.test(menu.entry.type)
              ? 'Open'
              : 'Open in source monitor',
          go: () => open(menu.entry),
        },
        menu.entry.type === 'Sequence' && {
          name: 'Open in source monitor',
          go: () => void perform('source.open', { item: menu.entry.item }),
        },
        { name: 'Rename', go: () => setRenaming(key(menu.entry)) },
        menu.entry.children && {
          name: 'Export every sequence in this bin',
          go: () => void exportBin(sequencesIn(menu.entry.children!)),
        },
        !menu.entry.children && {
          name: 'Create proxies',
          go: () =>
            void perform('media.createProxies', {
              items: items.includes(menu.entry.item) ? items : [menu.entry.item],
            }),
        },
        !menu.entry.children && {
          name: 'Attach proxy file',
          go: () => void attach(menu.entry.item),
        },
        !menu.entry.children && {
          name: 'Detach proxies',
          go: () => void perform('media.detachProxies', { items: [menu.entry.item] }),
        },
        !menu.entry.children && { name: 'Choose file', go: () => void relink(menu.entry.item) },
        !menu.entry.children && {
          name: 'New sequence from clip',
          go: () => void perform('file.newSequenceFromClip', { items: chosen() }),
        },
        !menu.entry.children && {
          name: 'Show in Finder',
          go: () => void reveal(menu.entry.item),
        },
        !menu.entry.children && {
          name: 'Properties',
          go: () => showProperties(chosen()),
        },
        ...bins
          .filter((b) => b.id !== parent && !chosen().includes(b.id!))
          .map((b) => ({ name: `Move to ${b.name}`, go: () => moveTo(b.id!, chosen()) })),
        parent !== undefined && {
          name: 'Move out of this bin',
          go: () => moveTo(crumbs.at(-2)?.id ?? null, chosen()),
        },
        {
          name: 'Remove from project',
          go: () => remove(items.includes(key(menu.entry)) ? items : [key(menu.entry)]),
        },
      ].filter((a) => !!a)
    : [];

  return (
    <Stack
      ref={section}
      component="section"
      aria-label="Project files"
      onKeyDown={keys.onKeyDown}
      sx={{ height: 1, minHeight: 0 }}
    >
      <PanelBar icon="material-symbols:video-library-outline-rounded" title="Project">
        <Tool
          label="Import files"
          icon="material-symbols:add-rounded"
          onClick={() => void importFiles()}
        />
        <Tool
          label="New bin"
          icon="material-symbols:create-new-folder-outline-rounded"
          onClick={() => void perform('file.newBin', { name: 'Bin', ...(parent && { parent }) })}
        />
        <BinViewMenu
          view={panel}
          again={looked}
          set={(command, input) => void setView(command, input)}
        />
      </PanelBar>
      <Stack spacing={0.5} sx={{ px: 2, pb: 1 }}>
        <TextField
          size="small"
          placeholder="Search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          inputProps={{ 'aria-label': 'Search project files' }}
        />
        <FormControlLabel
          label={<Typography variant="caption">Use proxies</Typography>}
          control={
            <Switch
              size="small"
              checked={Boolean(prefs?.values.media?.enableProxies)}
              onChange={(event) =>
                void perform('prefs.set', {
                  key: 'media.enableProxies',
                  value: event.target.checked,
                })
              }
            />
          }
        />
        {crumbs.length > 0 && (
          <ButtonBase
            {...landing(crumbs.at(-2)?.id ?? null)}
            onClick={() => {
              keys.focusLater('list');
              up();
            }}
            sx={{ justifyContent: 'flex-start', gap: 0.5, fontSize: 12 }}
          >
            <Icon icon="material-symbols:arrow-back-rounded" width={16} />
            Back from {crumbs.at(-1)!.name}
          </ButtonBase>
        )}
      </Stack>
      {mode === 'list' && (
        <Stack
          direction="row"
          role="group"
          aria-label="Sort by"
          sx={{ px: 2, overflow: 'hidden', flexShrink: 0 }}
        >
          {columns.map((c) => (
            <ButtonBase
              translate="no"
              key={c.name}
              aria-pressed={order.column === c.name}
              aria-label={`Sort by ${c.name}${order.column === c.name ? (order.descending ? ', downwards' : ', upwards') : ''}`}
              onClick={() => sortBy(c.name)}
              sx={{
                flexShrink: 0,
                justifyContent: 'flex-start',
                fontSize: 11,
                color: 'text.secondary',
              }}
              style={{
                width: c.name === 'Name' ? NAME : c.width,
                marginLeft: -scrolled * +(c === columns[0]),
              }}
            >
              {c.name}
              {order.column === c.name && (order.descending ? ' ↓' : ' ↑')}
            </ButtonBase>
          ))}
        </Stack>
      )}
      {mode === 'freeform' && panel ? (
        <FreeformView
          bin={parent}
          entries={shown.filter((e) => !e.children)}
          view={panel}
          selected={files}
          renaming={renaming}
          renamed={rename}
          clicked={keys.clicked}
          onSelect={select}
          onOpen={open}
          onMenu={(entry, x, y) => setMenu({ entry, x, y })}
        />
      ) : (
        <Box
          role="list"
          data-files
          tabIndex={-1}
          onPointerDown={(event) => {
            const from = event.target as HTMLElement;
            if (grid && event.button === 0 && !from.closest('button,input,[data-entry]'))
              marquee.start(event);
          }}
          onScroll={(event) => setScrolled(event.currentTarget.scrollLeft)}
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            position: 'relative',
            outline: 'none',
            px: 1.5,
            pb: 1.5,
            ...(grid && {
              display: 'grid',
              gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${panel?.view.iconSize ?? 110}px), 1fr))`,
              alignContent: 'start',
              gap: 1,
            }),
          }}
        >
          {!shown.length && (
            <Typography variant="caption" color="text.secondary" sx={{ px: 0.5 }}>
              {search ? 'Nothing matches' : 'Choose files or drop them here'}
            </Typography>
          )}
          {shown.map((entry) => {
            const id = key(entry);
            const info = status.find((s) => s.item === entry.item);
            return (
              <BinEntryRow
                key={id}
                entry={entry}
                id={id}
                mode={mode}
                columns={columns}
                cell={(column) => cell(entry, column)}
                scrub={panel?.hoverScrub ?? true}
                selected={selected.includes(id)}
                offline={info?.status === 'offline' || info?.status === 'missing'}
                unreadable={info?.status === 'unreadable'}
                onYouTube={videos.some((v) => v.item === entry.item)}
                proxy={Boolean(info?.proxy)}
                renaming={renaming === id}
                renamed={(name, byKey) => rename(entry, name, byKey)}
                landing={entry.children && landing(entry.id!)}
                drag={(event) =>
                  event.dataTransfer.setData(
                    ITEM,
                    JSON.stringify({
                      // A bin has no picture to put on the timeline, so it can only move.
                      ...(!entry.children && {
                        item: entry.item,
                        name: entry.name,
                        seconds: seconds(entry.duration),
                      }),
                      items: items.includes(id) ? items : [id],
                      ...(files.includes(id) && { files }),
                    })
                  )
                }
                onClick={(event) => {
                  // WebKit does not focus a button for a click.
                  event.currentTarget.focus();
                  keys.clicked(id, event.shiftKey);
                  if (event.shiftKey) select(between(shown.map(key), keys.anchor.current, id));
                  else if (event.metaKey)
                    select(
                      selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]
                    );
                  else if (entry.children) {
                    keys.focusLater('list');
                    open(entry);
                  } else select([id]);
                }}
                onOpen={() => open(entry)}
                onMenu={(x, y) => setMenu({ entry, x, y })}
                onRelink={() => void relink(entry.item)}
              />
            );
          })}
          {marquee.drawn}
        </Box>
      )}
      {menu && (
        <Menu
          open
          onClose={() => setMenu(undefined)}
          anchorReference="anchorPosition"
          anchorPosition={{ top: menu.y, left: menu.x }}
        >
          {actions.map((action) => (
            <MenuItem
              dense
              key={action.name}
              onClick={() => {
                setMenu(undefined);
                action.go();
              }}
            >
              {action.name}
            </MenuItem>
          ))}
        </Menu>
      )}
      {linking && <LinkOriginal video={linking} close={() => setLinking(undefined)} />}
    </Stack>
  );
}
