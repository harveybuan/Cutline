// The keyboard shortcuts window, and the store of the user's keys the menus read.
import type { Listed, Modifiers } from './pro-keymap';

import { useMemo, useState, useEffect, useSyncExternalStore } from 'react';

import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { Sheet } from '../studio/studio-controls';
import { Pick, perform, useQuery } from './pro-fields';
import { Tool } from '../editor/editor-controls';
import { query, pickSave, pickFiles } from './engine';
import { OWN, clean, shortcutText } from './pro-commands';
import { keepKeys, dropKeys, bringKeys } from './pro-key-sets';
import {
  isAction,
  onActions,
  actionKeys,
  setActionKey,
  resetActionKeys,
  defaultActionKey,
} from './pro-actions';
import { ROWS, byId, taken, search, holders, sameKeys, recorded, RESERVED } from './pro-keymap';

let list: Listed[] = [];
let engineKeys: Listed[] = [];
let both: Listed[] | undefined;
let loading = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
/** The engine's commands and the app's own actions. */
const read = () => {
  if (!both || engineKeys !== list) {
    engineKeys = list;
    both = [...list, ...actionKeys()];
  }
  return both;
};
onActions(() => {
  both = undefined;
  listeners.forEach((fn) => fn());
});
export async function reloadKeys() {
  loading = true;
  try {
    // Only what the menus and the search offer.
    list = (await query<Listed[]>('shortcuts.list', { platform: 'mac' })).filter((e) => !OWN[e.id]);
    listeners.forEach((fn) => fn());
  } finally {
    loading = false;
  }
}
/** Every rebindable command with the user's keys. */
export function useKeyList() {
  const keys = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (!list.length && !loading) void reloadKeys().catch(() => {});
  }, []);
  return keys;
}
export function useKeymap() {
  const keys = useKeyList();
  return useMemo(() => byId(keys), [keys]);
}

type Presets = { active: string; builtin: string[]; custom: string[]; canUndo: boolean };
const change = async (command: string, input: Record<string, unknown> = {}) => {
  const result = await perform(command, input);
  await reloadKeys().catch(() => {});
  return result;
};

const MODS: [keyof Modifiers, string, string][] = [
  ['ctrl', '⌃', 'Control'],
  ['alt', '⌥', 'Option'],
  ['shift', '⇧', 'Shift'],
  ['meta', '⌘', 'Command'],
];
const NONE: Modifiers = { meta: false, ctrl: false, alt: false, shift: false };

function Keyboard({
  keys,
  mods,
  setMods,
  pick,
}: {
  keys: Listed[];
  mods: Modifiers;
  setMods: (mods: Modifiers) => void;
  pick: (names: string[]) => void;
}) {
  const used = taken(keys, mods);
  return (
    <Stack spacing={0.5}>
      <ToggleButtonGroup
        size="small"
        aria-label="Modifier keys held"
        value={MODS.filter(([id]) => mods[id]).map(([id]) => id)}
        onChange={(_, ids: string[]) =>
          setMods({
            meta: ids.includes('meta'),
            ctrl: ids.includes('ctrl'),
            alt: ids.includes('alt'),
            shift: ids.includes('shift'),
          })
        }
      >
        {MODS.map(([id, sign, name]) => (
          <ToggleButton key={id} value={id} aria-label={name} sx={{ px: 1.5, py: 0.25 }}>
            {sign}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {ROWS.map((caps, index) => (
        <Stack key={index} direction="row" spacing={0.5}>
          {caps.map(([name, label, width]) => {
            const names = used.get(name);
            const does = names?.map(clean).join(', ');
            return (
              <ButtonBase
                key={name}
                title={does ?? 'Free'}
                aria-label={`${label ?? name}: ${does ?? 'free'}`}
                onClick={() => names && pick(names)}
                sx={{
                  flex: `${width ?? 1} 1 0`,
                  minWidth: 0,
                  height: 28,
                  fontSize: 11,
                  borderRadius: 0.5,
                  border: '1px solid',
                  borderColor: names ? 'primary.main' : 'divider',
                  bgcolor: names ? 'action.selected' : 'transparent',
                }}
              >
                {label ?? name}
              </ButtonBase>
            );
          })}
        </Stack>
      ))}
    </Stack>
  );
}

/** Waits for the next key press and reports it as a shortcut. */
function Recorder({ done }: { done: (keys: string) => void }) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') return done('');
      const keys = recorded(event);
      if (keys) done(keys);
      return undefined;
    };
    // Capture, so the dialog and the editor do not act on the key being recorded.
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [done]);
  return (
    <Typography role="status" variant="body2" color="primary.main">
      Press the new keys, or Escape to stop
    </Typography>
  );
}

function Row({
  entry,
  keys,
  defaultKey,
}: {
  entry: Listed;
  keys: Listed[];
  defaultKey: string | null;
}) {
  const [recording, setRecording] = useState(false);
  const [found, setFound] = useState<string>();
  const stop = useState(() => (next: string) => {
    setRecording(false);
    setFound(next || undefined);
  })[0];
  const name = clean(entry.label);
  const reserved = found ? RESERVED[found] : undefined;
  const others = found ? holders(keys, found, null, entry.id) : [];
  const own = isAction(entry.id);
  const assign = async () => {
    setFound(undefined);
    if (!found) return;
    // The engine and the app do not know each other's keys, so take them from the other here.
    for (const other of others)
      if (isAction(other.id)) setActionKey(other.id, '');
      else
        // The engine moves a general key by itself, but not one that belongs to a panel.
        for (const { keys: held, panel } of other.shortcuts)
          if (sameKeys(held, found) && (own || panel))
            await change('shortcuts.clear', {
              command: other.id,
              keys: held,
              ...(panel && { panel }),
            });
    if (own) setActionKey(entry.id, found);
    else await change('shortcuts.set', { command: entry.id, keys: found });
  };
  const clear = () =>
    own ? setActionKey(entry.id, '') : void change('shortcuts.clear', { command: entry.id });
  const reset = () => {
    if (own) return setActionKey(entry.id, defaultActionKey(entry.id) ?? '');
    return void change(
      defaultKey ? 'shortcuts.set' : 'shortcuts.clear',
      defaultKey ? { command: entry.id, keys: defaultKey } : { command: entry.id }
    );
  };
  return (
    <Box component="li" sx={{ py: 0.25 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Box sx={{ flex: 1, minWidth: 0, fontSize: 13 }}>
          {name}
          <Box component="span" sx={{ ml: 1, color: 'text.secondary', fontSize: 11 }}>
            {clean(entry.menu.join(' › ') || entry.category)}
          </Box>
        </Box>
        {entry.shortcuts.map((b) => (
          <Chip
            key={b.keys + b.panel}
            size="small"
            label={shortcutText(b.keys) + (b.panel ? ` ${clean(b.panel)}` : '')}
          />
        ))}
        <Button
          size="small"
          aria-label={`Record a key for ${name}`}
          onClick={() => setRecording(true)}
        >
          Record
        </Button>
        <Tool
          label={`Clear the keys of ${name}`}
          icon="material-symbols:backspace-outline-rounded"
          disabled={!entry.shortcuts.length}
          onClick={clear}
        />
        <Tool
          label={`Reset the keys of ${name}`}
          icon="material-symbols:restart-alt-rounded"
          onClick={reset}
        />
      </Stack>
      {recording && <Recorder done={stop} />}
      {found && (
        <Alert
          severity={reserved || others.length ? 'warning' : 'info'}
          action={
            <>
              <Button size="small" color="inherit" onClick={() => setFound(undefined)}>
                Cancel
              </Button>
              <Button
                size="small"
                color="inherit"
                disabled={Boolean(reserved)}
                onClick={() => void assign()}
              >
                Assign
              </Button>
            </>
          }
        >
          {reserved
            ? `${shortcutText(found)} is kept by Cutline for “${reserved}”. Choose other keys.`
            : others.length
              ? `${shortcutText(found)} is used by ${others.map((o) => clean(o.label)).join(', ')}. Assigning moves it to ${name}.`
              : `${shortcutText(found)} is free.`}
        </Alert>
      )}
    </Box>
  );
}

const SHOWN = 80;

export function ShortcutEditor({ close }: { close: () => void }) {
  const keys = useKeyList();
  const [moved, setMoved] = useState(0);
  const presets = useQuery<Presets>('shortcuts.presets', {}, moved);
  const commands = useQuery<{ id: string; defaultShortcut: string | null }[]>('command.list');
  const [words, setWords] = useState('');
  const [only, setOnly] = useState<string[]>();
  const [mods, setMods] = useState(NONE);
  const [name, setName] = useState('');
  useEffect(() => {
    void reloadKeys().catch(() => {});
  }, []);
  const defaults = useMemo(
    () => new Map((commands ?? []).map((c) => [c.id, c.defaultShortcut])),
    [commands]
  );
  const found = only
    ? keys.filter((e) => only.some((n) => n === e.label || n.startsWith(`${e.label} (`)))
    : search(keys, words);
  const after = async (work: Promise<unknown>) => {
    await work;
    setMoved((n) => n + 1);
  };
  // The engine answers nothing when it refuses, and then the app's keys stay as they are.
  const load = async (preset: string) => {
    if ((await change('shortcuts.loadPreset', { name: preset })) !== undefined) bringKeys(preset);
  };
  const save = async (set: string) => {
    if ((await change('shortcuts.savePreset', { name: set })) !== undefined) keepKeys(set);
  };
  const remove = async (set: string) => {
    if ((await change('shortcuts.deletePreset', { name: set })) !== undefined) dropKeys(set);
  };
  const importFile = async () => {
    const [path] = await pickFiles(['json']);
    if (path) await after(change('shortcuts.import', { path }));
  };
  const exportFile = async () => {
    const path = await pickSave('Shortcuts.json', ['json']);
    if (path) void perform('shortcuts.export', { path });
  };
  const all = presets ? [...presets.builtin, ...presets.custom] : [];
  return (
    <Sheet title="Keyboard shortcuts" close={close} wide>
      <Stack direction="row" spacing={1} alignItems="center">
        <Pick
          label="Set of keys"
          value={presets && all.includes(presets.active) ? presets.active : ''}
          choices={all.map((p) => [p, clean(p)])}
          onChange={(preset) => void after(load(preset))}
        />
        <Button
          color="inherit"
          sx={{ flexShrink: 0 }}
          disabled={!presets?.canUndo}
          onClick={() => void after(change('shortcuts.undo'))}
        >
          Undo change
        </Button>
        <Button
          color="inherit"
          sx={{ flexShrink: 0 }}
          onClick={() => {
            resetActionKeys();
            void after(load('FilmCraft Default'));
          }}
        >
          Reset all
        </Button>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField
          size="small"
          label="Name for a new set"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          disabled={!name.trim()}
          onClick={() => {
            void after(save(name.trim()));
            setName('');
          }}
        >
          Save set
        </Button>
        <Button
          color="error"
          disabled={!presets?.custom.includes(presets.active)}
          onClick={() => void after(remove(presets!.active))}
        >
          Delete this set
        </Button>
        <Button onClick={() => void importFile()}>Import</Button>
        <Button onClick={() => void exportFile()}>Export</Button>
      </Stack>
      <Typography variant="caption" color="text.secondary">
        A file holds only the editor engine’s keys. The app’s own keys, such as playing, tools and
        view, are kept on this Mac with each set you save.
      </Typography>
      <Keyboard keys={keys} mods={mods} setMods={setMods} pick={setOnly} />
      <TextField
        size="small"
        label="Search commands or keys"
        value={words}
        onChange={(e) => {
          setOnly(undefined);
          setWords(e.target.value);
        }}
      />
      {only && <Chip label="Showing one key. Show all" onClick={() => setOnly(undefined)} />}
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {found.slice(0, SHOWN).map((entry) => (
          <Row
            key={entry.id}
            entry={entry}
            keys={keys}
            defaultKey={defaults.get(entry.id) ?? null}
          />
        ))}
      </Box>
      {!keys.length && <Typography variant="caption">No shortcuts to show yet</Typography>}
      {found.length > SHOWN && (
        <Typography variant="caption" color="text.secondary">
          {found.length - SHOWN} more. Search to narrow the list.
        </Typography>
      )}
    </Sheet>
  );
}
