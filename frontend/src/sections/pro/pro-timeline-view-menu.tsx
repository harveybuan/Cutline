// The button in the timeline bar for what the clips show and how tall the tracks are.
import type { Switches } from './pro-timeline-view';

import { useRef, useState, useSyncExternalStore } from 'react';

import Menu from '@mui/material/Menu';
import Divider from '@mui/material/Divider';
import Checkbox from '@mui/material/Checkbox';
import MenuItem from '@mui/material/MenuItem';

import { run } from './engine';
import { useQuery } from './pro-fields';
import { Tool } from '../editor/editor-controls';
import { flip, onView, readView, allHeights } from './pro-timeline-view';

export const useView = () => useSyncExternalStore(onView, readView, readView);

const SWITCHES: [keyof Switches, string][] = [
  ['thumbnails', 'Show video thumbnails'],
  ['waveforms', 'Show audio waveforms'],
  ['videoNames', 'Show video names'],
  ['audioNames', 'Show audio names'],
  ['boostQuiet', 'Boost quiet audio waveforms'],
  ['dynamic', 'Dynamic audio waveforms'],
];

export function ViewMenu() {
  const marks = useQuery<{ show_duplicate_frame_markers: boolean; show_through_edits: boolean }>(
    'state.inspect'
  );
  const { switches } = useView();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLSpanElement>(null);
  const tracks = (expand: boolean) => {
    setOpen(false);
    allHeights(expand);
  };
  return (
    <>
      <span ref={button} style={{ display: 'inline-flex' }}>
        <Tool
          label="Timeline display"
          icon="material-symbols:tune-rounded"
          onClick={() => setOpen(true)}
        />
      </span>
      <Menu anchorEl={() => button.current!} open={open} onClose={() => setOpen(false)}>
        {SWITCHES.map(([name, label]) => (
          <MenuItem
            key={name}
            dense
            role="menuitemcheckbox"
            aria-checked={switches[name]}
            onClick={() => flip(name)}
          >
            <Checkbox
              size="small"
              checked={switches[name]}
              tabIndex={-1}
              disableRipple
              slotProps={{ input: { 'aria-hidden': true } }}
              sx={{ p: 0, mr: 1 }}
            />
            {label}
          </MenuItem>
        ))}
        <Divider />
        {(
          [
            [
              'sequence.showDuplicateFrameMarkers',
              'Mark frames used twice',
              marks?.show_duplicate_frame_markers,
            ],
            [
              'sequence.showThroughEdits',
              'Mark cuts that take nothing out',
              marks?.show_through_edits,
            ],
          ] as const
        ).map(([command, label, on]) => (
          <MenuItem
            key={command}
            dense
            role="menuitemcheckbox"
            aria-checked={Boolean(on)}
            onClick={() => void run(command, { on: !on })}
          >
            <Checkbox
              size="small"
              checked={Boolean(on)}
              tabIndex={-1}
              disableRipple
              slotProps={{ input: { 'aria-hidden': true } }}
              sx={{ p: 0, mr: 1 }}
            />
            {label}
          </MenuItem>
        ))}
        <Divider />
        <MenuItem dense onClick={() => tracks(true)}>
          Expand all tracks
        </MenuItem>
        <MenuItem dense onClick={() => tracks(false)}>
          Minimise all tracks
        </MenuItem>
      </Menu>
    </>
  );
}
