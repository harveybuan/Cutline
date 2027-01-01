// The open sequences, above the timeline. A project can hold many.
import type { BinItem } from './engine-types';

import { useRef, useState } from 'react';

import Tab from '@mui/material/Tab';
import Menu from '@mui/material/Menu';
import Tabs from '@mui/material/Tabs';
import Stack from '@mui/material/Stack';
import MenuItem from '@mui/material/MenuItem';

import { entriesOf } from './pro-tree';
import { useEngine } from './engine';
import { RunningJob } from './pro-running';
import { Tool } from '../editor/editor-controls';
import { send, useQuery, perform } from './pro-fields';

const TAB = 'application/x-cutline-sequence';

export function SequenceTabs() {
  const { project, sequence } = useEngine();
  const state = useQuery<{ open_sequences: number[] }>('state.inspect');
  const [anchor, setAnchor] = useState<HTMLElement>();
  const holder = useRef<HTMLSpanElement>(null);
  const all = entriesOf((project?.root.children ?? []) as BinItem[]).filter(
    (e) => e.type === 'Sequence'
  );
  const open = (state?.open_sequences ?? []).flatMap((id) => all.find((s) => s.item === id) ?? []);
  const shut = all.filter((s) => !open.includes(s));
  // One sequence needs no tabs, only the way to a second one.
  if (!sequence) return null;
  const move = (item: number, index: number) => void perform('sequence.moveTab', { item, index });
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{ flexShrink: 0, minHeight: 28, borderBottom: 1, borderColor: 'divider' }}
    >
      <Tabs
        value={open.some((s) => s.item === sequence.id) ? sequence.id : false}
        onChange={(_, item) => void perform('sequence.open', { item })}
        variant="scrollable"
        scrollButtons="auto"
        aria-label="Open sequences"
        sx={{
          minWidth: 0,
          minHeight: 28,
          pl: 0.75,
          '& .MuiTab-root': { minHeight: 28, py: 0, px: 1.25, fontSize: 12 },
        }}
      >
        {open.map((s, index) => (
          <Tab
            key={s.item}
            value={s.item}
            label={s.name}
            draggable
            title="Delete closes this tab. Shift and an arrow key move it."
            onDragStart={(e) => e.dataTransfer.setData(TAB, String(s.item))}
            onDragOver={(e) => e.dataTransfer.types.includes(TAB) && e.preventDefault()}
            onDrop={(e) => {
              const item = Number(e.dataTransfer.getData(TAB));
              if (!item) return;
              e.preventDefault();
              move(item, index);
            }}
            onKeyDown={(e) => {
              const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (e.shiftKey && step && open[index + step]) move(s.item, index + step);
              else if (/^(Delete|Backspace)$/.test(e.key) && open.length > 1)
                void perform('sequence.close', { item: s.item });
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        ))}
      </Tabs>
      {open.length > 1 && (
        <Tool
          label={`Close ${sequence.name}`}
          icon="material-symbols:close-rounded"
          size={15}
          onClick={() => void perform('sequence.close', { item: sequence.id })}
        />
      )}
      <span ref={holder}>
        <Tool
          label="Open or make a sequence"
          icon="material-symbols:add-rounded"
          size={16}
          onClick={() => setAnchor(holder.current!)}
        />
      </span>
      <RunningJob />
      {anchor && (
        <Menu open anchorEl={anchor} onClose={() => setAnchor(undefined)}>
          <MenuItem
            dense
            onClick={() => {
              setAnchor(undefined);
              send('file.newSequence');
            }}
          >
            New sequence…
          </MenuItem>
          {shut.map((s) => (
            <MenuItem
              translate="no"
              dense
              key={s.item}
              onClick={() => {
                setAnchor(undefined);
                void perform('sequence.open', { item: s.item });
              }}
            >
              {s.name}
            </MenuItem>
          ))}
        </Menu>
      )}
    </Stack>
  );
}
