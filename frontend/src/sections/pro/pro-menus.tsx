// The menu bar, the command search and the keyboard.
import type { ReactNode } from 'react';
import type { Listed } from './pro-keymap';
import type { Node } from './pro-commands';
import type { Command } from './engine-types';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Tooltip from '@mui/material/Tooltip';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Autocomplete from '@mui/material/Autocomplete';

import { Icon } from 'src/ui/icon';

import { useLabels } from './pro-labels';
import { send, perform } from './pro-fields';
import { useKeymap } from './pro-shortcuts';
import { keyOf, commandFor } from './pro-keymap';
import './pro-key-tools';
import './pro-key-transport';
import { useCommands } from './engine';
import { actionCommands } from './pro-actions';
import { OWN, clean, matches, menuTree, searchable, shortcutText } from './pro-commands';

type Keymap = Map<string, Listed>;
/** A menu entry of the app itself, beside the engine's commands. */
type Entry = Node & { run?: () => void };

const hint = (command: Command, map: Keymap) => {
  const key = keyOf(command, map);
  return key ? shortcutText(key) : '';
};

function Entries({ nodes, map, close }: { nodes: Entry[]; map: Keymap; close: () => void }) {
  const [sub, setSub] = useState<{ node: Node; anchor: HTMLElement }>();
  return (
    <>
      {nodes.map((node) => {
        const command = node.command;
        const blocked = command?.blocked;
        return (
          <Tooltip
            key={command?.id ?? node.label}
            title={blocked ? clean(blocked) : ''}
            placement="right"
          >
            <span>
              <MenuItem
                dense
                disabled={Boolean(blocked)}
                aria-haspopup={node.children ? 'menu' : undefined}
                onClick={(event) => {
                  if (node.children) setSub({ node, anchor: event.currentTarget });
                  else {
                    close();
                    if (node.run) node.run();
                    else send(command!.id);
                  }
                }}
                onKeyDown={(event) => {
                  if (node.children && event.key === 'ArrowRight')
                    setSub({ node, anchor: event.currentTarget });
                }}
                sx={{ gap: 4, justifyContent: 'space-between', fontSize: 13 }}
              >
                <span translate={command?.id.startsWith('app.language.') ? 'no' : undefined}>
                  {node.label}
                </span>
                {node.children ? (
                  <Icon icon="material-symbols:chevron-right-rounded" width={16} />
                ) : (
                  <Box component="span" sx={{ color: 'text.secondary', fontSize: 11 }}>
                    {command ? hint(command, map) : ''}
                  </Box>
                )}
              </MenuItem>
            </span>
          </Tooltip>
        );
      })}
      {sub && (
        <Menu
          open
          anchorEl={sub.anchor}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
          onClose={() => setSub(undefined)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'ArrowLeft') setSub(undefined);
          }}
        >
          <Entries nodes={sub.node.children!} map={map} close={close} />
        </Menu>
      )}
    </>
  );
}

function Search({ commands, map, close }: { commands: Command[]; map: Keymap; close: () => void }) {
  return (
    <Dialog
      open
      onClose={close}
      fullWidth
      maxWidth="sm"
      sx={{ '& .MuiDialog-container': { alignItems: 'flex-start' } }}
    >
      <Box sx={{ p: 1.5 }}>
        <Autocomplete
          open
          autoHighlight
          disablePortal
          options={searchable(commands)}
          getOptionKey={(c) => c.id}
          getOptionLabel={(c) => clean(c.label)}
          getOptionDisabled={(c) => Boolean(c.blocked)}
          filterOptions={(options, { inputValue }) => {
            const words = inputValue.toLowerCase().split(/\s+/);
            return options.filter((c) => {
              const text = clean([...c.menu, c.label, c.id].join(' ')).toLowerCase();
              return words.every((w) => text.includes(w));
            });
          }}
          onChange={(_, command) => {
            if (!command) return;
            close();
            send(command.id);
          }}
          slotProps={{ listbox: { sx: { maxHeight: '55vh' } } }}
          renderOption={({ key, ...props }, c) => (
            <Box component="li" key={key} {...props} sx={{ gap: 2 }}>
              <Box sx={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                {clean(c.label)}
                <Box sx={{ color: 'text.secondary', fontSize: 11 }}>
                  {clean(c.blocked ?? c.menu.join(' › '))}
                </Box>
              </Box>
              <Box component="span" sx={{ color: 'text.secondary', fontSize: 11 }}>
                {hint(c, map)}
              </Box>
            </Box>
          )}
          renderInput={(params) => (
            <TextField
              {...params}
              autoFocus
              placeholder="Search commands"
              inputProps={{ ...params.inputProps, 'aria-label': 'Search commands' }}
            />
          )}
        />
        <Box sx={{ height: '56vh' }} />
      </Box>
    </Dialog>
  );
}

const typing = (target: EventTarget | null) =>
  target instanceof Element &&
  Boolean(
    target.closest('input,textarea,select,[contenteditable="true"],[role=dialog],[role=menu]')
  );
/** Keys that belong to the control which has focus. */
const owned = (target: EventTarget | null, key: string) =>
  target instanceof Element &&
  ((/^( |Enter)$/.test(key) && Boolean(target.closest('button,[role=button],[role=tab]'))) ||
    (/^(Arrow|Home|End)/.test(key) &&
      Boolean(target.closest('[role=slider],[role=listbox],[role=tablist],[role=menubar]'))));

/** The timeline's own keys count there, and when nothing in particular has focus. */
const onTimeline = (target: EventTarget | null) =>
  !(target instanceof Element) ||
  target === target.ownerDocument.body ||
  Boolean(target.closest('[data-area="Timeline"]'));

function useKeys(commands: Command[], map: Keymap, search: () => void) {
  const latest = useRef({ commands, map });
  latest.current.commands = commands;
  latest.current.map = map;
  useEffect(() => {
    const busy = (target: EventTarget | null) =>
      typing(target) || Boolean(document.querySelector('[role=dialog]'));
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || busy(event.target) || owned(event.target, event.key)) return;
      const press = (shortcut: string) => matches(event, shortcut);
      if (press('Cmd+Shift+P')) search();
      else {
        // The shell takes undo and redo. Copy, cut and paste arrive as their own events.
        if (['Cmd+Z', 'Cmd+Shift+Z', 'Cmd+C', 'Cmd+X', 'Cmd+V'].some(press)) return;
        const now = latest.current;
        const found = commandFor(event, now.commands, now.map, onTimeline(event.target), OWN);
        if (!found) return;
        // Held down, it would go on through one clip after another.
        if (event.repeat && found.id === 'edit.rippleDelete') return void event.preventDefault();
        send(found.id);
      }
      event.preventDefault();
    };
    const clipboard = (command: string) => (event: ClipboardEvent) => {
      if (busy(event.target) || window.getSelection()?.toString()) return;
      event.preventDefault();
      void perform(command);
    };
    const copy = clipboard('edit.copy');
    const cut = clipboard('edit.cut');
    const paste = clipboard('edit.paste');
    window.addEventListener('keydown', down);
    document.addEventListener('copy', copy);
    document.addEventListener('cut', cut);
    document.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', down);
      document.removeEventListener('copy', copy);
      document.removeEventListener('cut', cut);
      document.removeEventListener('paste', paste);
    };
  }, [search]);
}

export function MenuBar({
  openShortcuts,
  openSettings,
  side,
}: {
  openShortcuts: () => void;
  openSettings: () => void;
  side?: ReactNode;
}) {
  const listed = useCommands();
  const { name } = useLabels();
  // The label commands go by the names the user gave the labels.
  const commands = [
    ...listed.map((c) => (c.id.startsWith('edit.label.') ? { ...c, label: name(c.label) } : c)),
    ...actionCommands(),
  ];
  const map = useKeymap();
  const [open, setOpen] = useState<{ node: Node; anchor: HTMLElement }>();
  const [searching, setSearching] = useState(false);
  const [search] = useState(() => () => setSearching(true));
  useKeys(commands, map, search);
  const tree = () =>
    menuTree(commands).map((node) =>
      node.label === 'Edit'
        ? {
            ...node,
            children: [
              ...node.children!,
              { label: 'Keyboard shortcuts…', run: openShortcuts },
              { label: 'Settings…', run: openSettings },
            ] as Entry[],
          }
        : node
    );
  return (
    <Stack component="nav" aria-label="Menus" direction="row" alignItems="center" sx={{ px: 1.5 }}>
      {tree().map((node) => (
        <Button
          key={node.label}
          size="small"
          color="inherit"
          aria-haspopup="menu"
          aria-expanded={open?.node.label === node.label}
          onClick={(event) => setOpen({ node, anchor: event.currentTarget })}
          sx={{ minWidth: 0, fontWeight: 500 }}
        >
          {node.label}
        </Button>
      ))}
      <Button
        size="small"
        color="inherit"
        startIcon={<Icon icon="material-symbols:search-rounded" width={16} />}
        onClick={search}
        aria-label="Search commands"
        sx={{ ml: 1, color: 'text.secondary' }}
      >
        ⇧⌘P
      </Button>
      <Box sx={{ flex: 1 }} />
      {side}
      {open && (
        <Menu open anchorEl={open.anchor} onClose={() => setOpen(undefined)}>
          <Entries
            // The tree is rebuilt as commands change, so look the open menu up again.
            nodes={tree().find((n) => n.label === open.node.label)!.children!}
            map={map}
            close={() => setOpen(undefined)}
          />
        </Menu>
      )}
      {searching && <Search commands={commands} map={map} close={() => setSearching(false)} />}
    </Stack>
  );
}
