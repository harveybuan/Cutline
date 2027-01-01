// Small controls and calls shared by the pro panels.
import type { ReactNode } from 'react';
import type { State, Job } from './engine-types';

import { useRef, useState, useEffect, useSyncExternalStore } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';

import { Swatches } from './pro-palette';
import { loadPrefs } from './pro-prefs';
import { runAction } from './pro-actions';
import { ask, run, seek, query, useEngine, useJobsBegun, readPlayhead } from './engine';

/** Preferences are no part of the edit, so its revision does not tell that they changed. */
let changes = 0;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Run a command, then draw the monitor where the engine's playhead went. */
export async function perform<T = unknown>(command: string, input: Record<string, unknown> = {}) {
  const result = await run<T>(command, input);
  if (result !== undefined) {
    if (/^(prefs|labels)\./.test(command)) {
      changes += 1;
      void loadPrefs();
      listeners.forEach((listener) => listener());
    }
    const state = await ask<State>('state').catch(() => undefined);
    if (state && Math.abs(state.playhead - readPlayhead()) > 0.0005) await seek(state.playhead);
  }
  return result;
}

/** Run an action of the app, or open the command's form. One that needs nothing runs at once. */
export const send = (command: string) =>
  runAction(command) ||
  window.dispatchEvent(new CustomEvent('cutline-command', { detail: command }));

/** A reply that is read again when the edit or a preference changes, or `again` does. */
export function useQuery<T>(command: string, input: Record<string, unknown> = {}, again = 0) {
  const { state, project } = useEngine();
  const settings = useSyncExternalStore(
    listen,
    () => changes,
    () => 0
  );
  const [data, set] = useState<T>();
  const key = JSON.stringify(input);
  useEffect(() => {
    let open = true;
    query<T>(command, JSON.parse(key))
      .then((next) => open && set(next))
      .catch(() => open && set(undefined));
    return () => {
      open = false;
    };
  }, [command, key, again, settings, state?.revision, project]);
  return data;
}

/** The engine's jobs, followed every 400 ms while one is unfinished. */
export function useJobs() {
  const [jobs, set] = useState<(Job & { finished?: boolean; status?: string })[]>([]);
  const [again, setAgain] = useState(0);
  const { state } = useEngine();
  const latest = useJobsBegun();
  useEffect(() => {
    let open = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const next = await query<typeof jobs>('jobs.list').catch(() => []);
      if (!open) return;
      set(next);
      if (next.some((j) => !j.finished)) timer = setTimeout(read, 400);
    };
    void read();
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [state?.revision, again, latest]);
  return { jobs, watch: () => setAgain((n) => n + 1) };
}

export function Pick({
  label,
  value,
  choices,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  choices: (string | [string, string])[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <TextField
      select
      fullWidth
      size="small"
      label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      // An empty value can have a name of its own, which would be left out otherwise.
      slotProps={
        choices.some((c) => c[0] === '')
          ? { select: { displayEmpty: true }, inputLabel: { shrink: true } }
          : {}
      }
    >
      {choices.map((choice) => {
        const [id, name] = typeof choice === 'string' ? [choice, choice] : choice;
        return (
          <MenuItem key={id} value={id}>
            {name}
          </MenuItem>
        );
      })}
    </TextField>
  );
}

/** A text box that reports when the user leaves it or presses Enter. */
export function Entry({
  label,
  value,
  onCommit,
  multiline,
  number,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  multiline?: boolean;
  number?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <TextField
      fullWidth
      size="small"
      label={label}
      type={number ? 'number' : 'text'}
      multiline={multiline}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== undefined && draft !== value) onCommit(draft);
        setDraft(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !(multiline && event.shiftKey)) {
          event.preventDefault();
          (event.target as HTMLElement).blur();
        }
      }}
    />
  );
}

/** A colour well. The system picker sends many values; only the chosen one is committed. */
export function Colour({
  label,
  name = label,
  value,
  onCommit,
  plain,
}: {
  label: string;
  /** What it is called where the label alone is not clear. */
  name?: string;
  value: string;
  onCommit: (value: string) => void;
  /** Without the colours of the project beside it. */
  plain?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => {
    const el = input.current;
    if (!el) return undefined;
    el.value = value.slice(0, 7);
    const done = () => commit.current(el.value);
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, [value]);
  return (
    <Stack direction="row" alignItems="center" spacing={1}>
      <Stack
        component="label"
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ fontSize: 12 }}
      >
        <Box
          component="input"
          type="color"
          ref={input}
          aria-label={name}
          sx={{ width: 34, height: 28, p: 0, border: 0, bgcolor: 'transparent' }}
        />
        <span>{label}</span>
      </Stack>
      {!plain && <Swatches label={name} onPick={onCommit} />}
    </Stack>
  );
}

/** The tabs inside a panel, quieter than those of the panels. */
export const innerTabs = {
  flexShrink: 0,
  minHeight: 34,
  px: 1,
  '& .MuiTab-root': { minHeight: 34, minWidth: 0, px: 1, py: 0.5, fontSize: 12.5 },
} as const;

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack spacing={1.25} sx={{ px: 2, pb: 2 }}>
      <Box component="h3" sx={{ m: 0, fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>
        {title}
      </Box>
      {children}
    </Stack>
  );
}
