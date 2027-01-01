// Coordinates project edits, undo boundaries, playback and shortcuts below the application header.

'use client';

import type { Mode, Notice } from '../editor-preview';
import type { EditorClock } from '../editor-clock';
import type { Clip, Asset, Project } from '../../studio/types';
import type { Playback } from '../../discovery/view/youtube-browser';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';

import { MediaBin } from '../editor-media';
import { Timeline } from '../editor-tracks';
import { Preview } from '../editor-preview';
import { Inspector } from '../editor-inspector';
import { YouTubeBrowser } from '../../discovery/view/youtube-browser';
import { follow, partners, copyLinked, splitLinked, removeLinked } from '../editor-links';
import {
  FPS,
  mark,
  clamp,
  endOf,
  clipAt,
  MAX_END,
  makeClip,
  canSplit,
  MAX_CLIPS,
  MAX_TRACK,
  makeTitle,
  withClips,
  projectEnd,
  toggleMuted,
  withDuration,
} from '../editor-timeline';

type Props = {
  project: Project;
  clock: EditorClock;
  /** The agent panel needs the room, so leave the inspector out. */
  compact: boolean;
  onChange: (next: Project) => void;
  mediaUrl: (assetId: string) => string;
  /** Why an original cannot be seen right now. */
  notice?: Notice;
  onProfile?: (assetId: string, profile: string) => void;
  onRelink?: (assetId: string) => void;
  onImport: () => void;
  onLinkImport: () => void;
  onRemove: (assetId: string) => void;
  onExport: () => void;
  onDiscover: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  paused: boolean;
  mode: Mode;
  onMode: (mode: Mode) => void;
  onWatch: (video: string, time: number) => void;
  onYouTube: (video: Playback, from: number, to: number) => void;
};

export function Editor({
  project,
  clock,
  compact,
  onChange,
  mediaUrl,
  notice,
  onProfile,
  onRelink,
  onImport,
  onLinkImport,
  onRemove,
  onDiscover,
  paused,
  mode,
  onMode,
  onYouTube,
  onWatch,
}: Props) {
  const [selectedId, select] = useState<string | undefined>(() => project.Clips[0]?.Id);
  const [draft, preview] = useState<Project>();
  const [message, notify] = useState('');
  const trackVolumes = useRef(new Map<string, number>());
  const clipVolumes = useRef(new Map<string, number>());
  const prevAssets = useRef(project.Assets.length);
  const working = draft ?? project;
  const selected = working.Clips.find((clip) => clip.Id === selectedId);
  const end = projectEnd(project.Clips);
  const seek = (time: number) => clock.seek(clamp(time, 0, end));

  useEffect(() => {
    const stopOnHide = () => {
      if (document.hidden) clock.stop();
    };
    document.addEventListener('visibilitychange', stopOnHide);
    return () => {
      document.removeEventListener('visibilitychange', stopOnHide);
      clock.dispose();
    };
  }, [clock]);
  useEffect(() => {
    if (paused) clock.stop();
  }, [clock, paused]);
  useEffect(() => {
    preview(undefined);
    if (project.Assets.length > prevAssets.current) {
      const added = project.Clips.at(-1);
      select(added?.Id);
      if (added) clock.seek(added.Start);
    } else if (clock.read() > end) clock.seek(end);
    prevAssets.current = project.Assets.length;
  }, [project, clock, end]);

  const commit = (next: Project) => {
    clock.stop();
    preview(undefined);
    if (projectEnd(next.Clips) > MAX_END) {
      notify('The timeline can be up to 24 hours long.');
      return;
    }
    if (next.Clips.length > MAX_CLIPS) {
      notify('This timeline has reached its clip limit.');
      return;
    }
    onChange(next);
  };

  const changeClip = (updated: Clip, transient = false) => {
    clock.stop();
    const result = withClips(project, follow(project.Clips, updated));
    if (transient) preview(result);
    else commit(result);
  };

  const mute = (clips: Clip[], scope: 'track' | 'clip') => {
    const remembered = scope === 'track' ? trackVolumes.current : clipVolumes.current;
    commit({ ...project, Clips: toggleMuted(project.Clips, clips, remembered) });
  };
  const append = (clip: Clip) => {
    if (endOf(clip) > MAX_END || project.Clips.length >= MAX_CLIPS) {
      notify('A project can contain up to 1,000 clips and run for 24 hours.');
      return;
    }
    commit(withClips(project, [...project.Clips, clip]));
    select(clip.Id);
    clock.seek(clip.Start);
  };

  const addMedia = (asset: Asset, time = end, track = asset.Width ? 1 : 0) =>
    append(makeClip(asset, time, track));
  const addTitle = () => {
    const at = Math.min(MAX_END - 4, clock.read());
    const track = Math.max(
      1,
      ...project.Clips.filter((c) => c.Start < at + 4 && endOf(c) > at).map((c) => c.Track)
    );
    const clip = makeTitle(at, Math.min(track + 1, MAX_TRACK));
    append(withDuration(clip, end - at >= 0.05 ? Math.min(4, end - at) : 4));
  };
  const duplicate = () => {
    if (!selected) return;
    const copies = copyLinked(project.Clips, selected);
    if (
      copies.some((c) => endOf(c) > MAX_END) ||
      project.Clips.length + copies.length > MAX_CLIPS
    ) {
      notify('A project can contain up to 1,000 clips and run for 24 hours.');
      return;
    }
    const copy = copies.at(-1)!;
    commit(withClips(project, [...project.Clips, ...copies]));
    select(copy.Id);
    clock.seek(copy.Start);
  };
  const remove = () => {
    if (!selected) return;
    select(undefined);
    commit(withClips(project, removeLinked(project.Clips, selected)));
  };
  const cut = () => {
    const time = clock.read();
    const target = selected ?? clipAt(project.Clips, time);
    if (!target || !canSplit(target, time)) return;
    if (project.Clips.length + 1 + partners(project.Clips, target).length > MAX_CLIPS) return;
    const clips = splitLinked(project.Clips, target, time);
    select(clips[clips.findIndex((c) => c.Id === target.Id) + 1].Id);
    commit(withClips(project, clips));
  };
  const setMark = (side: 'In' | 'Out', time = clock.read()) => {
    if (end) {
      const range = mark(project, side, time, end);
      commit({ ...project, ...range });
      seek(range[side]);
    }
  };
  const toggle = () => {
    onMode('edit');
    if (clock.running()) clock.stop();
    else clock.play(end);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paused || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey)
        return;
      if (
        (e.target as HTMLElement)?.closest(
          'input, textarea, [contenteditable], [role="dialog"], [role="menu"], [role="listbox"]'
        )
      )
        return;
      switch (e.key.toLowerCase()) {
        case ' ':
          if (!e.repeat) toggle();
          break;
        case 'arrowleft':
          seek(clock.read() - (e.shiftKey ? 1 : 1 / FPS));
          break;
        case 'arrowright':
          seek(clock.read() + (e.shiftKey ? 1 : 1 / FPS));
          break;
        case 'home':
          seek(0);
          break;
        case 'end':
          seek(end);
          break;
        case 'i':
          setMark('In');
          break;
        case 'o':
          setMark('Out');
          break;
        case 's':
          if (!e.repeat) cut();
          break;
        case 't':
          if (!e.repeat) addTitle();
          break;
        case 'd':
          if (!e.repeat) duplicate();
          break;
        case 'backspace':
        case 'delete':
          remove();
          break;
        case 'escape':
          select(undefined);
          break;
        default:
          return;
      }
      onMode('edit');
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <Box
      component="main"
      onPointerDownCapture={(e) => {
        // Touching a clip or the ruler means working on the edit, so bring it on stage.
        if ((e.target as HTMLElement).closest('[data-clip], [data-ruler]')) onMode('edit');
      }}
      sx={{
        width: 1,
        height: 1,
        display: 'grid',
        minHeight: 0,
        overflow: 'hidden',
        gridTemplateColumns:
          'clamp(200px, 16vw, 280px) minmax(0, 1fr)' +
          (compact ? '' : ' clamp(248px, 19vw, 326px)'),
        gridTemplateRows: 'minmax(0, 1fr) clamp(224px, 31%, 420px)',
        gap: '1px',
        bgcolor: 'divider',
        userSelect: 'none',
        '& > section, & > aside': {
          minWidth: 0,
          minHeight: 0,
          overflow: 'hidden',
          bgcolor: 'background.paper',
        },
      }}
    >
      <MediaBin
        project={project}
        selected={selected}
        mediaUrl={mediaUrl}
        notice={notice}
        onImport={onImport}
        onLinkImport={onLinkImport}
        onRemove={onRemove}
        onRelink={onRelink}
        onAdd={(asset, time, track) => {
          addMedia(asset, time, track);
          onMode('edit');
        }}
        onSelect={(clip) => {
          select(clip.Id);
          seek(clip.Start);
          onMode('edit');
        }}
      />
      <Preview
        clock={clock}
        project={working}
        selected={selected}
        mediaUrl={mediaUrl}
        notice={notice}
        onRelink={onRelink}
        onSelect={select}
        onClip={changeClip}
        onImport={onImport}
        onDiscover={onDiscover}
        onToggle={toggle}
        onSeek={seek}
        mode={mode}
        onMode={onMode}
        browser={<YouTubeBrowser clock={clock} paused={paused} onAdd={onYouTube} />}
      />
      {!compact && (
        <Inspector
          clock={clock}
          project={working}
          selected={selected}
          onChange={commit}
          onClip={changeClip}
          onMute={(clip) => mute([clip], 'clip')}
          mediaUrl={mediaUrl}
          onLink={onRelink}
          onProfile={onProfile}
          onWatch={onWatch}
          onClear={() => select(undefined)}
        />
      )}
      <Timeline
        clock={clock}
        project={working}
        selected={selected}
        onSelect={select}
        onChange={commit}
        onDraft={preview}
        onMark={setMark}
        onCut={cut}
        onDuplicate={duplicate}
        onRemove={remove}
        onTitle={addTitle}
        onMute={(clips) => mute(clips, 'track')}
      />
      <Snackbar open={!!message} onClose={() => notify('')} autoHideDuration={4000}>
        <Alert severity="info" onClose={() => notify('')}>
          {message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
