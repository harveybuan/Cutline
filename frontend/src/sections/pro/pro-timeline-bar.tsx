// The tools and buttons above the lanes, and the right-click menu of clips.
import type { ToolName } from './pro-key-tools';
import type { Sequence } from './engine-types';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Slider from '@mui/material/Slider';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';

import { run, ask as read } from './engine';
import { TOOLS } from './pro-key-tools';
import { keyOf } from './pro-keymap';
import { useKeymap } from './pro-shortcuts';
import { shortcutText } from './pro-commands';
import { Tool } from '../editor/editor-controls';
import { allItems } from './pro-timeline-math';
import { turnInto } from './pro-shapes-actions';
import { ViewMenu } from './pro-timeline-view-menu';

export type { ToolName };

export const remove = (sequence: Sequence, ripple: boolean) => {
  const gap = sequence.gapSelection;
  if (gap) return run('sequence.closeGap', { track: gap.track, time: gap.start });
  if (sequence.transitionSelection.length) return run('sequence.removeTransition');
  return run(ripple ? 'edit.rippleDelete' : 'edit.clear');
};

export function Toolbar({
  sequence,
  tool,
  pick,
  snapping,
  linked,
  zoom,
  onZoom,
  onFit,
  workArea,
  renderBar,
  onRenderBar,
}: {
  sequence: Sequence;
  tool: ToolName;
  pick: (tool: ToolName) => void;
  snapping: boolean;
  linked: boolean;
  /** 0 to 1. */
  zoom: number;
  onZoom: (next: number) => void;
  onFit: () => void;
  workArea: boolean;
  renderBar: boolean;
  onRenderBar: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLSpanElement>(null);
  const keys = useKeymap();
  const toolLabel = (name: ToolName, label: string) => {
    const key = keyOf({ id: `app.tool.${name}`, shortcut: null }, keys);
    return key ? `${label} (${shortcutText(key)})` : label;
  };
  const split = <Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75 }} />;
  const add = (video: number, audio: number) => {
    setAdding(false);
    void run('sequence.addTracks', { video, audio });
  };
  return (
    <Box
      role="toolbar"
      aria-label="Timeline tools"
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        px: 1.25,
        py: 0.25,
        gap: 0.25,
      }}
    >
      {TOOLS.map((t) => (
        <Tool
          key={t.name}
          label={toolLabel(t.name, t.label)}
          icon={t.icon}
          active={tool === t.name}
          onClick={() => pick(t.name)}
        />
      ))}
      {split}
      <Tool
        label={snapping ? 'Turn snapping off' : 'Turn snapping on'}
        icon="material-symbols:align-horizontal-center-rounded"
        active={snapping}
        onClick={() => void run('sequence.snap', { on: !snapping })}
      />
      <Tool
        label={linked ? 'Turn linked selection off' : 'Turn linked selection on'}
        icon="material-symbols:link-rounded"
        active={linked}
        onClick={() => void run('sequence.linkedSelection', { on: !linked })}
      />
      {split}
      <Tool
        label="Add edit at playhead"
        icon="material-symbols:add-column-right-outline-rounded"
        onClick={() => void run('sequence.addEdit')}
      />
      <Tool
        label="Delete"
        icon="material-symbols:delete-outline-rounded"
        onClick={() => void remove(sequence, false)}
      />
      <Tool
        label="Ripple delete"
        icon="material-symbols:delete-sweep-outline-rounded"
        onClick={() => void remove(sequence, true)}
      />
      <Tool
        label="Add marker"
        icon="material-symbols:bookmark-add-outline-rounded"
        onClick={() => void run('markers.add')}
      />
      {split}
      <Tool
        label={workArea ? 'Hide work area bar' : 'Show work area bar'}
        icon="material-symbols:width-rounded"
        active={workArea}
        onClick={() => void run('sequence.workAreaBar', { show: !workArea })}
      />
      <Tool
        label={renderBar ? 'Hide render bar' : 'Show render bar'}
        icon="material-symbols:speed-rounded"
        active={renderBar}
        onClick={onRenderBar}
      />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, ml: 'auto' }}>
        <Slider
          size="small"
          aria-label="Timeline zoom"
          min={0}
          max={1}
          step={0.005}
          value={zoom}
          onChange={(_, value) => onZoom(value as number)}
          sx={{ width: 110, mr: 1 }}
        />
        <Tool label="Zoom to fit" icon="material-symbols:fit-width-rounded" onClick={onFit} />
        <ViewMenu />
        <span ref={addButton} style={{ display: 'inline-flex' }}>
          <Tool
            label="Add tracks"
            icon="material-symbols:add-rounded"
            onClick={() => setAdding(true)}
          />
        </span>
      </Box>
      <Menu anchorEl={() => addButton.current!} open={adding} onClose={() => setAdding(false)}>
        <MenuItem onClick={() => add(1, 0)}>Add video track</MenuItem>
        <MenuItem onClick={() => add(0, 1)}>Add audio track</MenuItem>
      </Menu>
    </Box>
  );
}

export function ClipMenu({
  at,
  sequence,
  onClose,
}: {
  at?: { x: number; y: number };
  sequence: Sequence;
  onClose: () => void;
}) {
  const chosen = new Set(sequence.selection);
  const linked = allItems(sequence).some((i) => chosen.has(i.clip) && i.link !== null);
  // Another part of the editor asks for the values these need.
  const ask = (id: string) =>
    window.dispatchEvent(new CustomEvent('cutline-command', { detail: id }));
  const pictured = sequence.video.flatMap((t) => t.items).find((i) => chosen.has(i.clip))?.clip;
  const [kept, setKept] = useState<number>();
  useEffect(() => {
    let open = !!at && pictured !== undefined;
    if (open)
      read<{ kept: boolean }>('clip', { clip: pictured })
        .then((clip) => open && setKept(clip.kept ? pictured : undefined))
        .catch(() => {});
    return () => {
      open = false;
    };
  }, [at, pictured]);
  const into: [string, () => unknown][] = [
    ['Make shapes…', () => turnInto('shapes')],
    ['Rasterize…', () => turnInto('film')],
    ['Upscale…', () => turnInto('larger')],
    ...(kept !== undefined && kept === pictured
      ? [['Bring back original', () => turnInto('back')] as [string, () => unknown]]
      : []),
  ];
  const items: ([string, () => unknown] | null)[] = [
    ['Cut', () => run('edit.cut')],
    ['Copy', () => run('edit.copy')],
    ['Paste', () => run('edit.paste')],
    ['Duplicate', () => run('edit.duplicate')],
    null,
    ['Delete', () => run('edit.clear')],
    ['Ripple delete', () => run('edit.rippleDelete')],
    null,
    ['Enable or disable', () => run('clip.enable')],
    [linked ? 'Unlink' : 'Link', () => run('clip.link')],
    ['Group', () => run('clip.group')],
    ['Ungroup', () => run('clip.ungroup')],
    ['Nest…', () => ask('clip.nest')],
    null,
    ...(pictured ? into : []),
    null,
    ['Speed and duration…', () => ask('clip.speedDuration')],
    ['Add frame hold', () => run('clip.frameHold')],
    ['Scale to frame size', () => run('clip.scaleToFrameSize')],
    ['Audio gain…', () => ask('clip.audioGain')],
  ];
  return (
    <Menu
      open={!!at}
      onClose={onClose}
      anchorReference="anchorPosition"
      anchorPosition={at ? { left: at.x, top: at.y } : undefined}
    >
      {items.map((item, n) =>
        item ? (
          <MenuItem
            key={item[0]}
            dense
            onClick={() => {
              onClose();
              void item[1]();
            }}
          >
            {item[0]}
          </MenuItem>
        ) : (
          <Divider key={n} />
        )
      )}
    </Menu>
  );
}
