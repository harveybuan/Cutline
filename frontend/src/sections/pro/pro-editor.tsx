// The full editor: every panel around one timeline, all speaking to the editing engine.
'use client';

import type { ReactNode } from 'react';
import type { Project } from '../studio/types';
import type { PanelDo } from './pro-panel-actions';
import type { PanelId, Arrangement } from './pro-panels';
import type { Playback } from '../discovery/view/youtube-browser';

import { useRef, useState, useEffect } from 'react';

import { Box, Alert, Stack, Button, Snackbar, Typography } from '@mui/material';

import { nowIn } from './pro-panel-actions';
import { Panels } from './pro-panels-view';
import { step, openIn, visible, groupOf, showPanel, otherSide, closePanel } from './pro-panels';
import { Bin } from './pro-bin';
import { Mixer } from './pro-mixer';
import { TrimMonitor } from './pro-trim';
import { Scopes } from './pro-scopes';
import { MenuBar } from './pro-menus';
import { Multicam } from './pro-multicam';
import { MaskPanel } from './pro-mask-panel';
import { TextPanel } from './pro-text';
import { Monitor } from './pro-monitor';
import { addVideo } from './pro-youtube';
import { ColorPanel } from './pro-color';
import { SoundPanel } from './pro-sound';
import { SourceMonitor } from './pro-source';
import { ProTimeline } from './pro-timeline';
import { EffectsPanel } from './pro-effects';
import { EffectControls } from './pro-inspector';
import { useSession } from './pro-session';
import { LevelMeter } from './pro-meter';
import { ScriptPanel } from './pro-script';
import { MarkersPanel } from './pro-markers';
import { TimecodePanel } from './pro-timecode';
import { ReferenceMonitor } from './pro-reference';
import { Notes, MetadataPanel } from './pro-metadata';
import { ShortcutEditor } from './pro-shortcuts';
import { Edge, useLayout, WorkspaceMenu } from './pro-workspaces-menu';
import { GraphicsPanel } from './pro-graphics';
import { HistoryPanel } from './pro-history';
import { Browse } from './pro-browse';
import { useFiles } from './pro-covers';
import { Learn } from './pro-learn';
import { pageOf } from './pro-pages';
import { openSettings } from './pro-windows';
import { Float, canFloat, openFloat } from './pro-float';
import './pro-appearance';
import { SequenceTabs } from './pro-sequence-tabs';
import { LostWork } from './pro-results';
import { Windows } from './pro-windows-view';
import { CommandDialogs } from './pro-dialogs';
import { EditorClock } from '../editor/editor-clock';
import { pause, notify, dismiss, useEngine } from './engine';
import { BrowserTools, YouTubeBrowser } from '../discovery/view/youtube-browser';

// The body of every panel in the list of pro-panels.ts. The three that need something from the
// editor are made where they are drawn.
const BODIES: Record<Exclude<PanelId, 'youtube' | 'source' | 'script'>, () => ReactNode> = {
  media: () => <Bin />,
  browse: () => <Browse />,
  effects: () => <EffectsPanel />,
  graphics: () => <GraphicsPanel />,
  text: () => <TextPanel />,
  markers: () => <MarkersPanel />,
  info: () => <MetadataPanel />,
  history: () => <HistoryPanel />,
  edit: () => <Monitor />,
  trim: () => <TrimMonitor />,
  cameras: () => <Multicam />,
  controls: () => <EffectControls />,
  masks: () => <MaskPanel />,
  color: () => <ColorPanel />,
  sound: () => <SoundPanel />,
  mixer: () => <Mixer />,
  scopes: () => <Scopes />,
  reference: () => <ReferenceMonitor />,
  timecode: () => <TimecodePanel />,
  notes: () => <Notes />,
  media2: () => <Bin />,
  media3: () => <Bin />,
  learn: () => <Learn />,
};

const SECTIONS = { left: 'Library', stage: 'Stage', right: 'Adjustments' } as const;

type Props = {
  project: Project;
  /** The file of each source of the simple edit. */
  paths: Record<string, string>;
  /** Back to the simple editor. */
  leave: () => void;
  onSaved: (saved: string) => void;
  /** A dialog of the app is open. */
  paused: boolean;
  /** The agent panel needs the room. */
  compact: boolean;
};
export function ProEditor({ project, paths, leave, onSaved, paused, compact }: Props) {
  const { notice, sequence, project: edit } = useEngine();
  const { phase, saved, gone, retry } = useSession(project, paths);
  useFiles();
  const { stored, set, change } = useLayout();
  // The panels that have a window of their own. Their place here is kept for them.
  const [floats, setFloats] = useState<string[]>([]);
  const layout = {
    ...stored.current,
    closed: [...stored.current.closed, ...floats.filter((f) => !stored.current.closed.includes(f))],
  };
  const [dialog, setDialog] = useState<'shortcuts'>();
  // How often a take was cued, so the Source picture is read again.
  const [cued, setCued] = useState(0);
  const [stage, setStage] = useState(project.Clips.length ? layout.stage : 'youtube');
  // The panel last opened in a narrow editor, where both sides share one list of tabs.
  const [borrowed, setBorrowed] = useState<string>();
  // The YouTube page stops this clock when a video plays. The edit has a clock of its own.
  const [clock] = useState(() => new EditorClock());
  useEffect(() => onSaved(saved), [onSaved, saved]);
  useEffect(() => () => clock.dispose(), [clock]);
  useEffect(() => {
    if (paused) void pause();
  }, [paused]);
  // Choosing a layout brings its stage forward. A new project still starts on YouTube.
  const chosen = useRef(stored.name);
  useEffect(() => {
    if (chosen.current === stored.name) return;
    chosen.current = stored.name;
    setStage(layout.stage);
    setBorrowed(undefined);
  }, [stored.name, layout.stage]);

  const shownStage = openIn(layout, 'stage', stage);
  const shownLeft = openIn(layout, 'left', (compact && borrowed) || layout.left, compact);
  const shownRight = openIn(layout, 'right');
  // The arrangement as it is on screen.
  const onScreen = { ...layout, stage: shownStage };
  /** Change the arrangement, then bring `id` forward where it is now. */
  const arrange = (fn: (old: Arrangement) => Arrangement, id: string) => {
    const next = fn(onScreen);
    const group = id && groupOf(next, id);
    setStage(next.stage);
    if (group && group !== 'stage') setBorrowed(compact ? id : undefined);
    if (group) nowIn(SECTIONS[compact && group === 'right' ? 'left' : group]);
    // A panel that was opened here leaves its window.
    const still = floats.filter((f) => next.closed.includes(f));
    if (still.length < floats.length) setFloats(still);
    const closed = next.closed.filter((c) => !still.includes(c));
    // YouTube is for adding, not part of a layout.
    const kept = next.stage && next.stage !== 'youtube' ? next.stage : layout.stage;
    set((old) => ({ ...old, current: { ...old.current, ...next, closed, stage: kept } }));
  };
  const reveal = (id: string) => {
    if (floats.includes(id)) pageOf(id)?.focus();
    else arrange((old) => showPanel(old, id), id);
  };
  const dock = (id: string) => arrange((old) => showPanel(old, id), id);
  const float = (id: string) => {
    if (canFloat(id) && !floats.includes(id) && openFloat(id)) setFloats([...floats, id]);
  };
  const close = (id: string) => arrange((old) => closePanel(old, id), '');
  useEffect(() => {
    const show = (event: Event) => reveal((event as CustomEvent<string>).detail);
    const act = (event: Event) => {
      const { section, what } = (event as CustomEvent<{ section: string; what: PanelDo }>).detail;
      const id = { Library: shownLeft, Stage: shownStage, Adjustments: shownRight }[section];
      if (!id) return;
      if (what === 'close') close(id);
      else if (what === 'float') float(id);
      else
        arrange(
          (old) => (what === 'side' ? otherSide(old, id) : step(old, id, what === 'left' ? -1 : 1)),
          id
        );
    };
    const another = () => {
      const next = ['media', 'media2', 'media3'].find((id) => layout.closed.includes(id));
      if (next) reveal(next);
      else notify('Three media panels are open already.');
    };
    window.addEventListener('cutline-panel', show);
    window.addEventListener('cutline-panel-do', act);
    window.addEventListener('cutline-panel-media', another);
    return () => {
      window.removeEventListener('cutline-panel', show);
      window.removeEventListener('cutline-panel-do', act);
      window.removeEventListener('cutline-panel-media', another);
    };
  });
  const source = edit && (edit as { sourceItem?: number | null }).sourceItem;
  const shownSource = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    // Only a newly loaded source comes forward.
    if (source === shownSource.current) return;
    shownSource.current = source;
    if (source) reveal('source');
  });
  const floating = floats.includes('edit');
  useEffect(() => {
    if (shownStage !== 'edit' && !floating) void pause();
  }, [shownStage, floating]);

  const add = (video: Playback, from: number, to: number) => addVideo(video, from, to);
  if (phase !== 'open' || gone)
    return (
      <Stack alignItems="center" justifyContent="center" spacing={2} sx={{ height: 1 }}>
        <Typography color="text.secondary">
          {gone
            ? 'The editing engine stopped. Your last saved edit is safe.'
            : phase === 'failed'
              ? notice?.message || 'The full editor could not open this project.'
              : 'Opening the full editor…'}
        </Typography>
        {(gone || phase === 'failed') && (
          <Stack direction="row" spacing={1}>
            <Button color="inherit" onClick={leave}>
              Simple editor
            </Button>
            <Button variant="contained" onClick={retry}>
              Try again
            </Button>
          </Stack>
        )}
      </Stack>
    );
  const bodyOf = (id: string) => {
    if (id === 'youtube')
      return (
        <Stack sx={{ height: 1 }}>
          <YouTubeBrowser clock={clock} paused={paused} onAdd={add} />
        </Stack>
      );
    if (id === 'source') return <SourceMonitor key={cued} />;
    if (id === 'script')
      return (
        <ScriptPanel
          onCue={() => {
            reveal('source');
            setCued((n) => n + 1);
          }}
        />
      );
    return BODIES[id as keyof typeof BODIES]?.();
  };
  // A column with nothing open gives its room to the pictures.
  const hasLeft = Boolean(shownLeft);
  const hasRight = !compact && Boolean(shownRight);
  const wide = (size: number, fallback: string) => (size ? `min(${size}px, 40vw)` : fallback);
  const leftWidth = wide(layout.leftWidth, 'clamp(230px, 20vw, 340px)');
  const rightWidth = wide(layout.rightWidth, 'clamp(290px, 23vw, 400px)');
  const timeline = layout.timeline ? `min(${layout.timeline}px, 70%)` : 'clamp(240px, 38%, 480px)';
  const widthOf = (label: string) => (edge: HTMLElement) =>
    edge.parentElement?.querySelector(`[data-area="${label}"]`)?.getBoundingClientRect().width ?? 0;
  return (
    <Stack sx={{ height: 1 }}>
      <MenuBar
        openShortcuts={() => setDialog('shortcuts')}
        openSettings={() => openSettings()}
        side={
          <WorkspaceMenu
            stored={stored}
            set={set}
            toggle={(id) => (layout.closed.includes(id) ? reveal(id) : close(id))}
          />
        }
      />
      <Box
        component="main"
        onPointerDownCapture={(e) => {
          // Working on the timeline means working on the edit, so bring it on stage.
          const onTimeline = (e.target as HTMLElement).closest('[data-area="Timeline"]');
          if (onTimeline && !layout.closed.includes('edit')) setStage('edit');
        }}
        sx={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          display: 'grid',
          gridTemplateColumns: [hasLeft && leftWidth, 'minmax(0, 1fr)', hasRight && rightWidth]
            .filter(Boolean)
            .join(' '),
          gridTemplateRows: `minmax(0, 1fr) ${timeline}`,
          gap: '1px',
          bgcolor: 'divider',
          userSelect: 'none',
          '& > section': {
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
            bgcolor: 'background.paper',
          },
          '& > section:focus': { outline: 'none' },
          '& > section[data-wide]': { position: 'absolute', inset: 0, zIndex: 4 },
        }}
      >
        {hasLeft && (
          <Panels
            group="left"
            label="Library"
            tabs={visible(layout, 'left', compact)}
            open={shownLeft}
            layout={onScreen}
            body={bodyOf(shownLeft)}
            onOpen={reveal}
            onFloat={float}
            arrange={arrange}
          />
        )}
        <Panels
          group="stage"
          label="Stage"
          tabs={visible(layout, 'stage')}
          open={shownStage}
          layout={onScreen}
          body={bodyOf(shownStage)}
          onOpen={reveal}
          onFloat={float}
          arrange={arrange}
          side={
            shownStage === 'youtube' ? (
              <BrowserTools />
            ) : (
              <Typography variant="caption" color="text.secondary" sx={{ px: 1.5 }}>
                {sequence && sequence.settings.width + ' × ' + sequence.settings.height}
              </Typography>
            )
          }
        />
        {hasRight && (
          <Panels
            group="right"
            label="Adjustments"
            tabs={visible(layout, 'right')}
            open={shownRight}
            layout={onScreen}
            body={bodyOf(shownRight)}
            onOpen={reveal}
            onFloat={float}
            arrange={arrange}
          />
        )}
        <Box
          component="section"
          aria-label="Timeline"
          data-area="Timeline"
          sx={{ gridColumn: '1/-1' }}
        >
          <Stack direction="row" sx={{ height: 1 }}>
            <Stack sx={{ flex: 1, minWidth: 0 }}>
              <SequenceTabs />
              <Box sx={{ flex: 1, minHeight: 0 }}>
                <ProTimeline />
              </Box>
            </Stack>
            <LevelMeter />
          </Stack>
        </Box>
        {hasLeft && (
          <Edge
            size="leftWidth"
            label="Width of the left panel"
            from={widthOf('Library')}
            grow={1}
            set={(leftWidth) => change({ leftWidth })}
            sx={{
              position: 'absolute',
              top: 0,
              bottom: `calc(${timeline})`,
              left: leftWidth,
              width: 5,
            }}
          />
        )}
        {hasRight && (
          <Edge
            size="rightWidth"
            label="Width of the right panel"
            from={widthOf('Adjustments')}
            grow={-1}
            set={(rightWidth) => change({ rightWidth })}
            sx={{
              position: 'absolute',
              top: 0,
              bottom: `calc(${timeline})`,
              right: rightWidth,
              width: 5,
            }}
          />
        )}
        <Edge
          size="timeline"
          label="Height of the timeline"
          from={(edge) =>
            edge.parentElement?.querySelector('[data-area="Timeline"]')?.getBoundingClientRect()
              .height ?? 0
          }
          grow={-1}
          set={(height) => change({ timeline: height })}
          sx={{ position: 'absolute', left: 0, right: 0, bottom: `calc(${timeline})`, height: 5 }}
        />
      </Box>
      {floats.map((id) => (
        <Float key={id} id={id} dock={() => dock(id)}>
          {bodyOf(id)}
        </Float>
      ))}
      <CommandDialogs />
      <Windows />
      <LostWork />
      {dialog === 'shortcuts' && <ShortcutEditor close={() => setDialog(undefined)} />}
      <Snackbar
        key={notice?.at}
        open={!!notice}
        autoHideDuration={notice?.error ? 7000 : 3500}
        onClose={(_, reason) => reason !== 'clickaway' && dismiss()}
      >
        <Alert severity={notice?.error ? 'warning' : 'success'} onClose={dismiss}>
          {notice?.message}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
