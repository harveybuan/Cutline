// The project's scripts as tabs, in the order the user gave them.
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import ButtonBase from '@mui/material/ButtonBase';

import { moveTab } from './pro-script-settings';

const TAB = 'application/x-cutline-script-tab';

export function ScriptTabs({
  tabs,
  names,
  active,
  choose,
  reorder,
}: {
  /** Script items in the order shown. */
  tabs: number[];
  names: Map<number, string>;
  active: number;
  choose: (item: number) => void;
  reorder: (tabs: number[]) => void;
}) {
  return (
    <Stack
      role="tablist"
      aria-label="Open scripts"
      direction="row"
      sx={{ flexShrink: 0, overflowX: 'auto', px: 0.5, borderBottom: 1, borderColor: 'divider' }}
    >
      {tabs.map((item, at) => (
        <ButtonBase
          key={item}
          role="tab"
          draggable
          aria-selected={item === active}
          tabIndex={item === active ? 0 : -1}
          title="Left and Right change script; hold Shift to move the tab"
          onClick={() => choose(item)}
          onDragStart={(e) => e.dataTransfer.setData(TAB, `${item}`)}
          onDragOver={(e) => e.dataTransfer.types.includes(TAB) && e.preventDefault()}
          onDrop={(e) => {
            const moved = Number(e.dataTransfer.getData(TAB));
            if (!moved) return;
            e.preventDefault();
            reorder(moveTab(tabs, moved, at));
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            e.stopPropagation();
            const to = at + (e.key === 'ArrowLeft' ? -1 : 1);
            if (to < 0 || to >= tabs.length) return;
            if (e.shiftKey) reorder(moveTab(tabs, item, to));
            else {
              choose(tabs[to]);
              (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
            }
          }}
          sx={{
            px: 1.5,
            py: 0.75,
            flexShrink: 0,
            fontSize: 12,
            borderBottom: 2,
            borderColor: item === active ? 'primary.main' : 'transparent',
            color: item === active ? 'text.primary' : 'text.secondary',
            '&:focus-visible': { outline: '1px solid #4c9dff' },
          }}
        >
          <Box
            component="span"
            sx={{
              maxWidth: 140,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {names.get(item)}
          </Box>
        </ButtonBase>
      ))}
    </Stack>
  );
}
