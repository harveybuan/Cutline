// The viewer's settings, opened from the monitor's control bar.
import type { Settings, Compare } from './pro-viewer-math';

import { useRef, useEffect } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Popover from '@mui/material/Popover';
import FormControlLabel from '@mui/material/FormControlLabel';

import { Pick } from './pro-fields';
import { GuideSets } from './pro-viewer-guides';
import { Tool } from '../editor/editor-controls';
import { ZOOMS, SHOWS, GRIDS, COMPARES, QUALITIES } from './pro-viewer-math';
import {
  useHand,
  useMenu,
  setMenu,
  setViewer,
  useViewer,
  toggleHand,
  useReference,
  takeReference,
} from './pro-viewer';

const percent = (zoom: number) => Math.round(zoom * 100) + '%';
const SWITCHES = [
  ['rulers', 'Rulers'],
  ['safe', 'Safe margins'],
  ['checker', 'Checkerboard behind see-through parts'],
  ['locked', 'Lock guides'],
  ['hidden', 'Hide guides'],
  ['snap', 'Snap while moving things'],
] as const;

export function ViewerMenu() {
  const viewer = useViewer();
  const hand = useHand();
  const reference = useReference();
  const open = useMenu();
  // Closed when the monitor goes, so that it does not open again by itself.
  useEffect(() => () => setMenu(false), []);
  const anchor = useRef<HTMLSpanElement>(null);
  const { zoom, guides } = viewer;
  // The wheel reaches magnifications between the listed ones.
  const zooms = [...ZOOMS, ...(typeof zoom === 'number' && !ZOOMS.includes(zoom) ? [zoom] : [])];
  const compare = (next: string) => {
    if (next !== 'off' && !reference) takeReference();
    setViewer({ compare: next as Compare });
  };
  return (
    <>
      <Tool
        label={hand ? 'Stop dragging the picture' : 'Drag the picture to move about it'}
        icon="material-symbols:back-hand-outline-rounded"
        active={hand}
        disabled={zoom === 'fit' && !hand}
        onClick={toggleHand}
      />
      <span ref={anchor} style={{ display: 'inline-flex' }}>
        <Tool
          label="Viewer settings"
          icon="material-symbols:tune-rounded"
          active={open}
          onClick={() => setMenu(true)}
        />
      </span>
      <Popover
        open={open}
        onClose={() => setMenu(false)}
        anchorEl={() => anchor.current!}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        slotProps={{
          paper: { role: 'dialog', 'aria-label': 'Viewer settings', sx: { width: 270, p: 2 } },
        }}
      >
        <Stack spacing={1.5}>
          <Pick
            label="Magnification"
            value={String(zoom)}
            choices={[
              ['fit', 'Fit'],
              ...zooms.map((z): [string, string] => [String(z), percent(z)]),
            ]}
            onChange={(next) => setViewer({ zoom: next === 'fit' ? 'fit' : Number(next) })}
          />
          <Pick
            label="Quality while playing"
            value={viewer.quality}
            choices={QUALITIES}
            onChange={(next) => setViewer({ quality: next as Settings['quality'] })}
          />
          <Pick
            label="Quality while paused"
            value={viewer.paused}
            choices={QUALITIES}
            onChange={(next) => setViewer({ paused: next as Settings['paused'] })}
          />
          <Pick
            label="Show"
            value={viewer.show}
            choices={SHOWS}
            onChange={(next) => setViewer({ show: next as Settings['show'] })}
          />
          <Pick label="Comparison" value={viewer.compare} choices={COMPARES} onChange={compare} />
          {viewer.compare !== 'off' && (
            <Button size="small" variant="outlined" onClick={takeReference}>
              Use this picture as the reference
            </Button>
          )}
          <Pick
            label="Grid"
            value={viewer.grid}
            choices={GRIDS}
            onChange={(next) => setViewer({ grid: next as Settings['grid'] })}
          />
          <Stack>
            {SWITCHES.map(([id, label]) => (
              <FormControlLabel
                key={id}
                label={label}
                slotProps={{ typography: { fontSize: 12 } }}
                control={
                  <Switch
                    size="small"
                    checked={viewer[id]}
                    onChange={(_, on) => setViewer({ [id]: on })}
                  />
                }
              />
            ))}
          </Stack>
          <Button
            size="small"
            color="inherit"
            disabled={!guides.length}
            onClick={() => setViewer({ guides: [] })}
          >
            Clear guides
          </Button>
          <GuideSets />
        </Stack>
      </Popover>
    </>
  );
}
