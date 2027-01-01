// The Mac's own shell inside the editor. Agents started in it already know this project's tools.
import '@xterm/xterm/css/xterm.css';

import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';

import { listen } from '@tauri-apps/api/event';
import { useRef, useState, useEffect } from 'react';

import { Box, Alert, Stack, Button } from '@mui/material';

import { Edge } from 'src/ui/edge';

import { call, errorText } from '../../studio/studio-api';
import { Tool, PanelBar } from '../../editor/editor-controls';

const AGENTS = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['opencode', 'OpenCode'],
];
/** Shown when an agent has printed nothing for a while, and taken back once it does. */
const QUIET = 'Nothing yet. macOS may be asking if Cutline can open files. Look for its window.';
type Output = { Id: number; Data: string };
const bytes = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

export function AgentPanel({
  open,
  width,
  onWidth,
  watch,
  close,
}: {
  open: boolean;
  width: number;
  /** Pixels, or 0 to let the window decide. */
  onWidth: (pixels: number) => void;
  /** Start this agent with the task of watching the live recording. A new object asks again. */
  watch?: { agent: string };
  close: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const terminal = useRef<{ term: Terminal; fit: FitAddon } | undefined>(undefined);
  const session = useRef<number | undefined>(undefined);
  // Output can arrive before the start command returns its number.
  const early = useRef<Output[]>([]);
  const starting = useRef(false);
  const heard = useRef(0);
  const [running, setRunning] = useState(false);
  const [error, fail] = useState('');

  useEffect(() => {
    const out = listen<Output>('agent-output', ({ payload }) => {
      heard.current = Date.now();
      if (session.current === undefined) early.current.push(payload);
      else if (payload.Id === session.current) {
        terminal.current?.term.write(bytes(payload.Data));
        fail((shown) => (shown === QUIET ? '' : shown));
      }
    });
    const exit = listen<number>('agent-exit', ({ payload }) => {
      if (payload !== session.current) return;
      terminal.current?.term.write('\r\n\x1b[2mThe terminal has ended.\x1b[0m\r\n');
      setRunning(false);
    });
    return () => {
      [out, exit].forEach((u) => u.then((f) => f()).catch(() => {}));
      terminal.current?.term.dispose();
      terminal.current = undefined;
      call('agent_stop').catch(() => {});
    };
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || !open) return undefined;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 60 && el.clientHeight > 60) terminal.current?.fit.fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);

  const prepare = async () => {
    if (terminal.current) return terminal.current;
    const [{ Terminal: Xterm }, { FitAddon: Fit }] = await Promise.all([
      import('@xterm/xterm'),
      import('@xterm/addon-fit'),
    ]);
    const term = new Xterm({
      fontFamily: '"SF Mono", SFMono-Regular, Menlo, Monaco, monospace',
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: {
        background: '#111419',
        foreground: '#E6EAF0',
        cursor: '#5BE5B4',
        selectionBackground: '#5BE5B455',
      },
    });
    const fit = new Fit();
    term.loadAddon(fit);
    term.open(box.current!);
    term.onData((data) => {
      if (session.current !== undefined)
        call('agent_write', { id: session.current, data }).catch(() => {});
    });
    term.onResize(({ cols, rows }) => {
      if (session.current !== undefined)
        call('agent_resize', { id: session.current, cols, rows }).catch(() => {});
    });
    terminal.current = { term, fit };
    return terminal.current;
  };
  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    fail('');
    try {
      const { term, fit } = await prepare();
      session.current = undefined;
      early.current = [];
      term.reset();
      fit.fit();
      const id = await call<number>('agent_start', { cols: term.cols, rows: term.rows });
      session.current = id;
      early.current.filter((o) => o.Id === id).forEach((o) => term.write(bytes(o.Data)));
      early.current = [];
      setRunning(true);
      term.focus();
    } catch (e) {
      fail(errorText(e));
    } finally {
      starting.current = false;
    }
  };
  // Opening the panel opens the terminal. Hiding it leaves the work running.
  const begin = useRef(start);
  begin.current = start;
  useEffect(() => {
    if (!open) return;
    if (session.current === undefined) begin.current();
    else terminal.current?.term.focus();
  }, [open]);
  const launch = async (agent: string, live = false) => {
    fail('');
    terminal.current?.term.focus();
    const at = Date.now();
    try {
      await call('agent_launch', { id: session.current, agent, live });
    } catch (e) {
      fail(errorText(e));
      return;
    }
    // An agent whose settings live on another drive waits silently for that answer.
    setTimeout(() => {
      if (heard.current < at + 1500) fail(QUIET);
    }, 8000);
  };

  const run = useRef(launch);
  run.current = launch;
  const asked = useRef(watch);
  useEffect(() => {
    if (!watch || !open || !running || asked.current === watch) return undefined;
    // A shell that has just opened is still reading the user's setup.
    const timer = setTimeout(() => {
      asked.current = watch;
      void run.current(watch.agent, true);
    }, 1200);
    return () => clearTimeout(timer);
  }, [watch, open, running]);

  return (
    <Stack
      component="aside"
      aria-label="Terminal"
      sx={{
        width,
        position: 'relative',
        flexShrink: 0,
        minHeight: 0,
        display: open ? 'flex' : 'none',
        borderLeft: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
      }}
    >
      <Edge
        label="Width of the terminal"
        side="left"
        at="-1px"
        grow={-1}
        from={(edge) => edge.parentElement!.getBoundingClientRect().width}
        set={onWidth}
        reset={() => onWidth(0)}
      />
      <PanelBar icon="material-symbols:terminal-rounded" title="Terminal">
        {running ? (
          <Stack direction="row" sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
            {AGENTS.map(([agent, name]) => (
              <Button
                key={agent}
                size="small"
                color="inherit"
                title={'Runs ' + agent}
                onClick={() => launch(agent)}
                sx={{ minWidth: 0, fontSize: 12, color: 'text.secondary' }}
              >
                {name}
              </Button>
            ))}
          </Stack>
        ) : (
          <Button size="small" color="primary" onClick={start}>
            New terminal
          </Button>
        )}
        <Tool label="Hide terminal" icon="material-symbols:close-rounded" onClick={close} />
      </PanelBar>
      {error && (
        <Alert severity="warning" onClose={() => fail('')}>
          {error}
        </Alert>
      )}
      <Box
        ref={box}
        sx={{
          flex: 1,
          minHeight: 0,
          px: 1,
          pb: 1,
          overflow: 'hidden',
          bgcolor: 'background.default',
        }}
      />
    </Stack>
  );
}
