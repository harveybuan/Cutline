// What the monitors can do, for the menus, the search and the shortcuts window. Each one goes to
// the monitor on show: Source when it is open, otherwise the edit.
import type { Grid, Quality, Compare } from './pro-viewer-math';
import type { SourceControl } from './pro-viewer-transport';
import type { Kind, Stream } from './pro-viewer-transport-math';

import { notify } from './engine';
import { defineActions } from './pro-actions';
import { ZOOMS, SHOWS, GRIDS, COMPARES } from './pro-viewer-math';
import { playSlow, readSource, playProgram } from './pro-viewer-transport';
import {
  setMenu,
  readLoop,
  setViewer,
  readViewer,
  readPicture,
  readReference,
  takeReference,
  toggleLoop,
  toggleFull,
  monitorShown,
} from './pro-viewer';

const playing = (kind: Kind) => () => {
  const source = readSource();
  return source ? source.play(kind) : playProgram(kind, readLoop());
};
const onSource = (act: (source: SourceControl) => unknown) => () => {
  const source = readSource();
  return source ? act(source) : notify('Open a file in Source first', true);
};
/** These work on the edit's picture, so it has to be on show. */
const onEdit = (act: () => unknown) => () =>
  monitorShown() ? act() : notify('Show your edit first', true);
const slow = (direction: -1 | 1) => () => {
  const source = readSource();
  return source ? source.shuttle(direction / 4) : playSlow(direction);
};
const place = (insert: boolean, stream: Stream) =>
  onSource((source) => source.place(insert, stream));
const mark = (command: string) => onSource((source) => source.mark(command));
const step = (frames: -1 | 1, many = false) => onSource((source) => source.step(frames, many));
const playQuality = (quality: Quality) => () => setViewer({ quality });
const stillQuality = (paused: Quality) => () => setViewer({ paused });

const flip = (name: 'rulers' | 'safe' | 'checker' | 'locked' | 'hidden') => () =>
  setViewer({ [name]: !readViewer()[name] });
/** Keeps the picture on show as the reference. False when there is none yet. */
const keepReference = () => {
  if (readPicture()) takeReference();
  return Boolean(readPicture());
};
/** Comparing needs a picture to compare with, so the first comparison takes the one on show. */
const compare = (next: Compare) => () => {
  // Before the grade is drawn by the engine, so nothing has to be kept for it.
  if (next !== 'off' && next !== 'grade' && !readReference()) keepReference();
  setViewer({ compare: next });
};
let lastGrid: Grid = 'thirds';
const GRID_LABELS: Record<Grid, string> = {
  none: 'No grid',
  thirds: 'Thirds grid',
  cross: 'Cross grid',
  golden: 'Golden ratio grid',
  diagonals: 'Diagonals grid',
};
const COMPARE_LABELS: Record<Compare, string> = {
  off: 'Comparison off',
  side: 'Compare side by side',
  vertical: 'Compare split left and right',
  horizontal: 'Compare split top and bottom',
  grade: 'Compare before and after the grade',
};

const PLAY = ['Playback'];
const SOURCE = ['Playback', 'Source'];
const PLAYING = ['View', 'Playback quality'];
const STILL = ['View', 'Paused quality'];
const SIZE = ['View', 'Magnification'];
const GUIDES = ['View', 'Guides'];

defineActions([
  {
    id: 'app.monitor.playInToOut',
    label: 'Play in to out',
    menu: PLAY,
    key: 'Alt+K',
    run: playing('inToOut'),
  },
  {
    id: 'app.monitor.playInToOutRolls',
    label: 'Play in to out with run-up and run-on',
    menu: PLAY,
    key: 'Shift+Space',
    run: playing('rolls'),
  },
  {
    id: 'app.monitor.playToOut',
    label: 'Play from the playhead to the out mark',
    menu: PLAY,
    key: 'Ctrl+Space',
    run: playing('toOut'),
  },
  {
    id: 'app.monitor.playAround',
    label: 'Play around the playhead',
    menu: PLAY,
    run: playing('around'),
  },
  {
    id: 'app.monitor.loop',
    label: 'Loop playback',
    menu: PLAY,
    run: () => {
      const source = readSource();
      return source ? source.loop() : toggleLoop();
    },
  },
  {
    id: 'app.monitor.slowForward',
    label: 'Play slowly forwards',
    menu: PLAY,
    run: slow(1),
  },
  {
    id: 'app.monitor.slowBackward',
    label: 'Play slowly backwards',
    menu: PLAY,
    run: slow(-1),
  },
  {
    id: 'app.monitor.sourceStepBack',
    label: 'Step back one source frame',
    menu: SOURCE,
    run: step(-1),
  },
  {
    id: 'app.monitor.sourceStepForward',
    label: 'Step forward one source frame',
    menu: SOURCE,
    run: step(1),
  },
  {
    id: 'app.monitor.sourceStepManyBack',
    label: 'Step back several source frames',
    menu: SOURCE,
    run: step(-1, true),
  },
  {
    id: 'app.monitor.sourceStepManyForward',
    label: 'Step forward several source frames',
    menu: SOURCE,
    run: step(1, true),
  },
  {
    id: 'app.monitor.sourceGoToIn',
    label: 'Go to the source in mark',
    menu: SOURCE,
    run: mark('markers.goToIn'),
  },
  {
    id: 'app.monitor.sourceGoToOut',
    label: 'Go to the source out mark',
    menu: SOURCE,
    run: mark('markers.goToOut'),
  },
  {
    id: 'app.monitor.sourceClearIn',
    label: 'Clear the source in mark',
    menu: SOURCE,
    run: mark('markers.clearIn'),
  },
  {
    id: 'app.monitor.sourceClearOut',
    label: 'Clear the source out mark',
    menu: SOURCE,
    run: mark('markers.clearOut'),
  },
  {
    id: 'app.monitor.sourceClearInOut',
    label: 'Clear both source marks',
    menu: SOURCE,
    run: mark('markers.clearInOut'),
  },
  {
    id: 'app.monitor.insertPicture',
    label: 'Insert the picture only',
    menu: SOURCE,
    run: place(true, 'picture'),
  },
  {
    id: 'app.monitor.insertSound',
    label: 'Insert the sound only',
    menu: SOURCE,
    run: place(true, 'sound'),
  },
  {
    id: 'app.monitor.overwritePicture',
    label: 'Overwrite with the picture only',
    menu: SOURCE,
    run: place(false, 'picture'),
  },
  {
    id: 'app.monitor.overwriteSound',
    label: 'Overwrite with the sound only',
    menu: SOURCE,
    run: place(false, 'sound'),
  },
  {
    id: 'app.monitor.sourceExportFrame',
    label: 'Export the source frame…',
    menu: SOURCE,
    run: onSource((source) => source.exportFrame()),
  },
  {
    id: 'app.monitor.fullScreen',
    label: 'Full screen picture',
    menu: ['View'],
    key: 'Ctrl+`',
    run: onEdit(toggleFull),
  },
  {
    id: 'app.monitor.snap',
    label: 'Snap in the monitor',
    menu: ['View'],
    run: () => {
      const snap = !readViewer().snap;
      setViewer({ snap });
      notify(snap ? 'Snapping in the monitor is on' : 'Snapping in the monitor is off');
    },
  },
  {
    id: 'app.monitor.zoomFit',
    label: 'Fit the picture of the edit',
    menu: SIZE,
    key: 'Cmd+Shift+0',
    run: () => setViewer({ zoom: 'fit' }),
  },
  // Every step of the list, in order. 100% has a key, so it is written out.
  ...ZOOMS.map((zoom) =>
    zoom === 1
      ? {
          id: 'app.monitor.zoomActual' as const,
          label: 'Show the picture of the edit at 100%',
          menu: SIZE,
          key: 'Cmd+Shift+1',
          run: () => setViewer({ zoom: 1 }),
        }
      : {
          id: `app.monitor.zoom${Math.round(zoom * 100)}` as const,
          label: `Show the picture of the edit at ${Math.round(zoom * 100)}%`,
          menu: SIZE,
          run: () => setViewer({ zoom }),
        }
  ),
  {
    id: 'app.monitor.sourceZoomFit',
    label: 'Fit the source picture',
    menu: SIZE,
    key: 'Cmd+Alt+Shift+0',
    run: () => setViewer({ sourceZoom: 'fit' }),
  },
  {
    id: 'app.monitor.sourceZoomActual',
    label: 'Show the source picture at 100%',
    menu: SIZE,
    key: 'Cmd+Alt+Shift+1',
    run: () => setViewer({ sourceZoom: 1 }),
  },
  {
    id: 'app.monitor.playingAuto',
    label: 'Automatic while playing',
    menu: PLAYING,
    run: playQuality('auto'),
  },
  {
    id: 'app.monitor.playingFull',
    label: 'Full while playing',
    menu: PLAYING,
    run: playQuality('full'),
  },
  {
    id: 'app.monitor.playingHalf',
    label: 'Half while playing',
    menu: PLAYING,
    run: playQuality('half'),
  },
  {
    id: 'app.monitor.playingQuarter',
    label: 'Quarter while playing',
    menu: PLAYING,
    run: playQuality('quarter'),
  },
  {
    id: 'app.monitor.playingEighth',
    label: 'Eighth while playing',
    menu: PLAYING,
    run: playQuality('eighth'),
  },
  {
    id: 'app.monitor.playingSixteenth',
    label: 'Sixteenth while playing',
    menu: PLAYING,
    run: playQuality('sixteenth'),
  },
  {
    id: 'app.monitor.pausedAuto',
    label: 'Automatic while paused',
    menu: STILL,
    run: stillQuality('auto'),
  },
  {
    id: 'app.monitor.pausedFull',
    label: 'Full while paused',
    menu: STILL,
    run: stillQuality('full'),
  },
  {
    id: 'app.monitor.pausedHalf',
    label: 'Half while paused',
    menu: STILL,
    run: stillQuality('half'),
  },
  {
    id: 'app.monitor.pausedQuarter',
    label: 'Quarter while paused',
    menu: STILL,
    run: stillQuality('quarter'),
  },
  {
    id: 'app.monitor.pausedEighth',
    label: 'Eighth while paused',
    menu: STILL,
    run: stillQuality('eighth'),
  },
  {
    id: 'app.monitor.pausedSixteenth',
    label: 'Sixteenth while paused',
    menu: STILL,
    run: stillQuality('sixteenth'),
  },
  {
    id: 'app.monitor.addGuide',
    label: 'Add a guide…',
    menu: GUIDES,
    run: onEdit(() => setMenu(true)),
  },
  {
    id: 'app.monitor.saveGuides',
    label: 'Save the guides under a name…',
    menu: GUIDES,
    run: onEdit(() => setMenu(true)),
  },
  {
    id: 'app.monitor.manageGuides',
    label: 'Apply or delete saved guides…',
    menu: GUIDES,
    run: onEdit(() => setMenu(true)),
  },
  {
    id: 'app.monitor.lockGuides',
    label: 'Lock or unlock guides',
    menu: GUIDES,
    run: flip('locked'),
  },
  {
    id: 'app.monitor.showGuides',
    label: 'Show or hide guides',
    menu: GUIDES,
    run: flip('hidden'),
  },
  {
    id: 'app.monitor.clearGuides',
    label: 'Clear guides',
    menu: GUIDES,
    run: () => setViewer({ guides: [] }),
  },
  {
    id: 'app.monitor.grid.toggle',
    label: 'Show or hide the grid',
    menu: ['View', 'Grid'],
    run: () => {
      const { grid } = readViewer();
      if (grid !== 'none') lastGrid = grid;
      setViewer({ grid: grid === 'none' ? lastGrid : 'none' });
    },
  },
  {
    id: 'app.monitor.rulers',
    label: 'Show or hide rulers',
    menu: ['View'],
    run: flip('rulers'),
  },
  {
    id: 'app.monitor.safeMargins',
    label: 'Show or hide safe margins',
    menu: ['View'],
    run: flip('safe'),
  },
  {
    id: 'app.monitor.checker',
    label: 'Checkerboard behind see-through parts',
    menu: ['View'],
    run: flip('checker'),
  },
  ...GRIDS.map(([grid]) => ({
    id: `app.monitor.grid.${grid}` as const,
    label: GRID_LABELS[grid],
    menu: ['View', 'Grid'],
    run: () => setViewer({ grid }),
  })),
  ...SHOWS.map(([show, name]) => ({
    id: `app.monitor.show.${show}` as const,
    label: `Show ${show === 'picture' ? 'the picture' : name.toLowerCase()}`,
    menu: ['View', 'Show'],
    run: () => setViewer({ show }),
  })),
  ...COMPARES.map(([next]) => ({
    id: `app.monitor.compare.${next}` as const,
    label: COMPARE_LABELS[next],
    menu: ['View', 'Comparison'],
    run: compare(next),
  })),
  {
    id: 'app.monitor.takeReference',
    label: 'Use this picture as the reference',
    menu: ['View', 'Comparison'],
    run: onEdit(() => keepReference() || notify('There is no picture to keep yet', true)),
  },
]);
