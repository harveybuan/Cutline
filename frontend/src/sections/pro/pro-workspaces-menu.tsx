// The layout menu, the edges that can be dragged, and keeping both in storage.
import type { Size, Layout, Stored } from './pro-workspaces';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';

import { Icon } from 'src/ui/icon';

import { Sheet } from '../studio/studio-controls';
import { PANELS } from './pro-panels';
import { load, clamp, choose, saveAs, remove, BUILT_IN, original } from './pro-workspaces';

const KEY = 'cutline.full-editor.layout';

export function useLayout() {
  const [stored, set] = useState<Stored>(() =>
    load(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY))
  );
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(stored));
  }, [stored]);
  const change = (part: Partial<Layout>) =>
    set((old) => ({ ...old, current: { ...old.current, ...part } }));
  return { stored, set, change };
}

/**
 * An edge between two areas. Dragging or the arrow keys change a size in pixels. `from` reads the
 * size on screen, because a size of 0 means the window decides it.
 */
export function Edge({
  size,
  label,
  from,
  grow,
  set,
  sx,
}: {
  size: Size;
  label: string;
  from: (edge: HTMLElement) => number;
  /** 1 when moving right or down makes it bigger, -1 when smaller. */
  grow: 1 | -1;
  set: (pixels: number) => void;
  sx: Record<string, unknown>;
}) {
  const across = size === 'timeline';
  const move = (start: number) => (amount: number) => set(clamp(size, start + amount * grow));
  return (
    <Box
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={across ? 'horizontal' : 'vertical'}
      onPointerDown={(event: React.PointerEvent<HTMLElement>) => {
        event.preventDefault();
        const edge = event.currentTarget;
        const at = across ? event.clientY : event.clientX;
        const to = move(from(edge));
        edge.setPointerCapture(event.pointerId);
        const drag = (e: PointerEvent) => to((across ? e.clientY : e.clientX) - at);
        const stop = () => {
          edge.removeEventListener('pointermove', drag);
          edge.removeEventListener('lostpointercapture', stop);
        };
        edge.addEventListener('pointermove', drag);
        edge.addEventListener('lostpointercapture', stop);
      }}
      onKeyDown={(event: React.KeyboardEvent<HTMLElement>) => {
        const step = across
          ? { ArrowDown: 16, ArrowUp: -16 }[event.key]
          : { ArrowRight: 16, ArrowLeft: -16 }[event.key];
        if (!step) return;
        event.preventDefault();
        move(from(event.currentTarget))(step);
      }}
      sx={{
        zIndex: 2,
        touchAction: 'none',
        cursor: across ? 'row-resize' : 'col-resize',
        '&:hover, &:focus-visible': { bgcolor: 'primary.main', outline: 'none' },
        ...sx,
      }}
    />
  );
}

export function WorkspaceMenu({
  stored,
  set,
  toggle,
}: {
  stored: Stored;
  set: (next: Stored) => void;
  /** Close a panel, or open a closed one. */
  toggle: (id: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [list, setList] = useState<HTMLElement>();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const pick = (next: Stored) => {
    setAnchor(undefined);
    set(next);
  };
  const reset = () => {
    const first = original(stored);
    pick({ ...stored, current: { ...first } });
    // The name stays the same, so the editor has to be told which stage belongs to it.
    setTimeout(() =>
      window.dispatchEvent(new CustomEvent('cutline-panel', { detail: first.stage }))
    );
  };
  const names = [...Object.keys(BUILT_IN), ...Object.keys(stored.saved)];
  const taken = Boolean(BUILT_IN[name.trim()]);
  return (
    <>
      <Button
        size="small"
        color="inherit"
        aria-haspopup="menu"
        aria-label={`Layout: ${stored.name}`}
        endIcon={<Icon icon="material-symbols:expand-more-rounded" width={16} />}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ color: 'text.secondary', flexShrink: 0 }}
      >
        {stored.name}
      </Button>
      {anchor && (
        <Menu
          open
          anchorEl={anchor}
          onClose={() => {
            setAnchor(undefined);
            setList(undefined);
          }}
        >
          {names.map((n) => (
            <MenuItem
              key={n}
              dense
              selected={n === stored.name}
              onClick={() => pick(choose(stored, n))}
            >
              {n}
            </MenuItem>
          ))}
          <Divider />
          <MenuItem
            dense
            aria-haspopup="menu"
            onClick={(e) => setList(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') setList(e.currentTarget);
            }}
            sx={{ justifyContent: 'space-between' }}
          >
            Panels
            <Icon icon="material-symbols:chevron-right-rounded" width={16} />
          </MenuItem>
          <MenuItem
            dense
            onClick={() => {
              setAnchor(undefined);
              setName('');
              setNaming(true);
            }}
          >
            Save this layout…
          </MenuItem>
          <MenuItem dense onClick={() => reset()}>
            Reset layout
          </MenuItem>
          {stored.saved[stored.name] && (
            <MenuItem dense onClick={() => pick(remove(stored, stored.name))}>
              Delete “{stored.name}”
            </MenuItem>
          )}
        </Menu>
      )}
      {anchor && list && (
        <Menu
          open
          anchorEl={list}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
          onClose={() => setList(undefined)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'ArrowLeft') setList(undefined);
          }}
        >
          {PANELS.map(({ id, label }) => {
            const shown = !stored.current.closed.includes(id);
            return (
              <MenuItem
                key={id}
                dense
                role="menuitemcheckbox"
                aria-checked={shown}
                onClick={() => toggle(id)}
              >
                <Box component="span" aria-hidden sx={{ width: 22 }}>
                  {shown ? '✓' : ''}
                </Box>
                {label}
              </MenuItem>
            );
          })}
        </Menu>
      )}
      {naming && (
        <Sheet title="Save layout" close={() => setNaming(false)}>
          <TextField
            autoFocus
            size="small"
            label="Name"
            value={name}
            error={taken}
            helperText={taken ? 'That name is taken by a built-in layout' : ''}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            variant="contained"
            disabled={!name.trim() || taken}
            onClick={() => {
              set(saveAs(stored, name));
              setNaming(false);
            }}
          >
            Save
          </Button>
        </Sheet>
      )}
    </>
  );
}
