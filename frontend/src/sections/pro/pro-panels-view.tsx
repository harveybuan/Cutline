// One group of panels: its tabs, which can be dragged, their menu, and the open panel.
import type { ReactNode } from 'react';
import type { Group, Arrangement } from './pro-panels';

import { useState, Fragment } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { canFloat } from './pro-float';
import { step, canGo, place, groupOf, labelOf, otherSide, closePanel } from './pro-panels';

const TYPE = 'application/x-cutline-panel-tab';
// The panel being dragged. A browser hides what is carried until it is dropped.
let carried = '';

const tabId = (id: string) => `pro-tab-${id}`;
/** After the menu has closed and the tabs have moved. */
const focusTab = (id: string) =>
  requestAnimationFrame(() => document.getElementById(tabId(id))?.focus());

export function Panels({
  group,
  label,
  tabs,
  open,
  layout,
  body,
  side,
  onOpen,
  onFloat,
  arrange,
}: {
  group: Group;
  label: string;
  tabs: string[];
  /** Empty when every panel here is closed. */
  open: string;
  layout: Arrangement;
  body: ReactNode;
  /** Put a panel in a window of its own. */
  onFloat: (id: string) => void;
  side?: ReactNode;
  onOpen: (id: string) => void;
  /** Change the arrangement and show the panel where it is then. */
  arrange: (change: (layout: Arrangement) => Arrangement, id: string) => void;
}) {
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement }>();
  const [list, setList] = useState<HTMLElement>();
  /** Panels that belong here and are closed. */
  const closed = layout.groups[group].filter((id) => layout.closed.includes(id));
  // Where a dragged tab will land: before this one, or at the end with null.
  const [mark, setMark] = useState<{ before: string | null }>();

  const accepts = (types: readonly string[]) => types.includes(TYPE) && canGo(carried, group);
  const landing = (e: React.DragEvent) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-panel]');
    if (!tab) return null;
    const box = tab.getBoundingClientRect();
    const at = tabs.indexOf(tab.dataset.panel!);
    return e.clientX < box.left + box.width / 2 ? tabs[at] : (tabs[at + 1] ?? null);
  };
  const lineOn = (id: string) => {
    if (!mark) return undefined;
    if (mark.before === id) return 'inset 2px 0 0';
    return mark.before === null && id === tabs.at(-1) ? 'inset -2px 0 0' : undefined;
  };

  const run = (change: (l: Arrangement) => Arrangement) => {
    const { id } = menu!;
    setMenu(undefined);
    const next = change(layout);
    const to = groupOf(next, id)!;
    const closed = next.closed.includes(id);
    arrange(change, closed ? '' : id);
    focusTab(closed ? next[to] : id);
  };
  const items = menu
    ? [
        { name: 'Move left', change: (l: Arrangement) => step(l, menu.id, -1) },
        { name: 'Move right', change: (l: Arrangement) => step(l, menu.id, 1) },
        { name: 'Move to the other side', change: (l: Arrangement) => otherSide(l, menu.id) },
        { name: 'Close', change: (l: Arrangement) => closePanel(l, menu.id) },
      ]
    : [];

  return (
    <Stack component="section" aria-label={label} data-area={label}>
      <Stack
        direction="row"
        alignItems="center"
        onDragOver={(e) => {
          if (!accepts(e.dataTransfer.types)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const before = landing(e);
          if (mark?.before !== before) setMark({ before });
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMark(undefined);
        }}
        onDrop={(e) => {
          setMark(undefined);
          if (!accepts(e.dataTransfer.types)) return;
          e.preventDefault();
          const id = carried;
          const before = landing(e);
          carried = '';
          arrange((l) => place(l, id, group, before), id);
        }}
        sx={{ flexShrink: 0, borderBottom: '1px solid', borderColor: 'divider' }}
      >
        <Tabs
          value={open || false}
          onChange={(_, id) => onOpen(id)}
          variant="scrollable"
          // The menu beside them lists every tab, so arrows would only take room from the tabs.
          scrollButtons={false}
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 38,
            pl: 0.75,
            '& .MuiTab-root': { minHeight: 38, minWidth: 0, px: 1.25, fontSize: 12 },
          }}
        >
          {tabs.map((id) => (
            <Tab
              key={id}
              id={tabId(id)}
              value={id}
              label={labelOf(id)}
              data-panel={id}
              draggable
              aria-haspopup="menu"
              onDragStart={(e: React.DragEvent) => {
                carried = id;
                e.dataTransfer.setData(TYPE, id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => {
                carried = '';
                setMark(undefined);
              }}
              onContextMenu={(e: React.MouseEvent<HTMLElement>) => {
                e.preventDefault();
                setMenu({ id, anchor: e.currentTarget });
              }}
              onKeyDown={(e: React.KeyboardEvent<HTMLElement>) => {
                if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
                e.preventDefault();
                e.stopPropagation();
                setMenu({ id, anchor: e.currentTarget });
              }}
              sx={{ boxShadow: lineOn(id), color: lineOn(id) ? 'primary.main' : undefined }}
            />
          ))}
        </Tabs>
        <IconButton
          size="small"
          title="All panels here"
          aria-label={`All panels in ${label}`}
          aria-haspopup="menu"
          onClick={(e) => setList(e.currentTarget)}
          sx={{ borderRadius: 1, color: 'text.secondary', flexShrink: 0 }}
        >
          <Icon icon="material-symbols:expand-more-rounded" width={18} />
        </IconButton>
        {side}
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0 }}>
        {open ? (
          <Fragment key={open}>{body}</Fragment>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            Every panel here is closed. Open one from the layout menu, under Panels.
          </Typography>
        )}
      </Box>
      {list && (
        <Menu open anchorEl={list} onClose={() => setList(undefined)}>
          {[...tabs, ...closed].flatMap((id, i) => [
            ...(closed.length && i === tabs.length ? [<Divider key="closed" />] : []),
            <MenuItem
              key={id}
              dense
              selected={id === open}
              onClick={() => {
                setList(undefined);
                onOpen(id);
              }}
              sx={{ color: i < tabs.length ? undefined : 'text.secondary' }}
            >
              {labelOf(id)}
            </MenuItem>,
          ])}
        </Menu>
      )}
      {menu && (
        <Menu open anchorEl={menu.anchor} onClose={() => setMenu(undefined)}>
          {items.map(({ name, change }) => (
            <MenuItem
              key={name}
              dense
              disabled={change(layout) === layout}
              onClick={() => run(change)}
            >
              {name}
            </MenuItem>
          ))}
          <MenuItem
            dense
            disabled={!canFloat(menu.id)}
            onClick={() => {
              setMenu(undefined);
              onFloat(menu.id);
            }}
          >
            Open in a window of its own
          </MenuItem>
        </Menu>
      )}
    </Stack>
  );
}
