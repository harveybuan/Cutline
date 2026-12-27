// The picture of the edit, drawn by the engine. What is seen here is what an export contains.
import type { View } from './pro-viewer-range';
import type { Sequence } from './engine-types';

import './pro-viewer-actions';

import { useState, useEffect } from 'react';

import { Box, Stack, Typography, IconButton } from '@mui/material';

import { Icon } from 'src/ui/icon';

import { TICKS } from './engine-types';
import { Screen } from './pro-viewer-screen';
import { TimeRuler } from './pro-viewer-ruler';
import { Countdown } from './pro-windows-view';
import { frameTicks, marksInput } from './pro-viewer-range';
import { useLoop, toggleLoop, toggleFull, useShownPicture } from './pro-viewer';
import { ViewerMenu } from './pro-viewer-menu';
import { Overlay, OverlayTools } from './pro-overlay';
import { Tool, Value } from '../editor/editor-controls';
import { formatTime } from '../editor/editor-timeline';
import {
  ask,
  run,
  play,
  seek,
  pause,
  record,
  toggle,
  useEngine,
  useMonitor,
  usePlayhead,
  readPlayhead,
} from './engine';

function Clock({ end }: { end: number }) {
  const time = usePlayhead();
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{ ml: '-10px', fontSize: 11, color: 'text.secondary' }}
    >
      <Value inline time value={time} label="Playhead time" max={end} onCommit={(t) => seek(t)} />
      <span>/ {formatTime(end, 0)}</span>
    </Stack>
  );
}

/** The time under the picture, with the sequence's In and Out. */
function EditRuler({ end, fps, sequence }: { end: number; fps: number; sequence?: Sequence }) {
  const time = usePlayhead();
  const { playing } = useEngine();
  const [view, setView] = useState<View>([0, 1]);
  const frame = frameTicks(fps, TICKS);
  const bounds = { start: 0, end: Math.round(end * TICKS) };
  const [markIn, markOut] = [sequence?.in ?? null, sequence?.out ?? null];
  return (
    <TimeRuler
      label="Edit"
      from={0}
      to={end}
      time={time}
      fps={fps}
      playing={playing}
      view={view}
      onView={setView}
      onSeek={(next) => void seek(next)}
      marks={{
        bounds,
        frame,
        range: {
          start: markIn ?? 0,
          end: markOut === null ? bounds.end : Math.min(bounds.end, markOut + frame),
        },
        set: { in: markIn !== null, out: markOut !== null },
        stamp: String(sequence?.id),
        // Without marks there is nothing to take hold of; I and O set them.
        onCommit:
          sequence && (markIn !== null || markOut !== null)
            ? (next, edge) => run('project.setMarks', marksInput(sequence.id, next, edge, frame))
            : undefined,
      }}
    />
  );
}

export function Monitor() {
  const { state, sequence, playing } = useEngine();
  const canvas = useMonitor();
  useShownPicture(canvas);
  const { width = 1920, height = 1080, frame_rate: rate } = sequence?.settings ?? {};
  const fps = rate ? rate.num / rate.den : 30;
  const end = state?.duration ?? 0;
  const marks = { from: sequence?.in ?? null, to: sequence?.out ?? null };
  const loop = useLoop();

  // An edit changes the picture under a playhead that stands still.
  const revision = state?.revision;
  useEffect(() => {
    if (revision !== undefined && !playing) void seek(readPlayhead());
    // Only for edits and for another sequence. Starting and stopping draw their own frames.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, sequence?.id]);

  return (
    <Stack sx={{ height: 1, bgcolor: 'background.default', containerType: 'inline-size' }}>
      <OverlayTools />
      <Screen
        size={{ width, height }}
        canvas={canvas}
        overlay={(w, h) => (
          <>
            {!!end && <Overlay width={w} height={h} />}
            <Countdown />
          </>
        )}
        empty={
          !end && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}
            >
              Drag a file from Media to the timeline
            </Typography>
          )
        }
      />
      {!!end && <EditRuler end={end} fps={fps} sequence={sequence} />}
      <Box
        sx={{
          minHeight: 50,
          flexShrink: 0,
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          whiteSpace: 'nowrap',
          px: 2,
          // Beside a wide terminal the buttons on the right take a second row.
          '@container (max-width: 480px)': {
            gridTemplateColumns: '1fr auto',
            '& > :last-child': { gridColumn: '1 / -1' },
          },
        }}
      >
        <Clock end={end} />
        <Stack direction="row" alignItems="center" spacing={0.25}>
          <Tool
            label="Previous edit"
            icon="material-symbols:skip-previous-rounded"
            onClick={() => jump('playhead.prevEdit')}
          />
          <Tool
            label="Previous frame · ←"
            icon="material-symbols:chevron-left-rounded"
            onClick={() => seek(readPlayhead() - 1 / fps)}
            size={22}
          />
          <IconButton
            disabled={!end}
            size="small"
            aria-label={playing ? 'Pause' : 'Play'}
            title="Play or pause · Space"
            onClick={() => toggle()}
            sx={{
              width: 34,
              height: 34,
              color: 'primary.contrastText',
              bgcolor: 'primary.main',
              '&:hover': { bgcolor: 'primary.light' },
            }}
          >
            <Icon
              icon={
                playing ? 'material-symbols:pause-rounded' : 'material-symbols:play-arrow-rounded'
              }
              width={23}
            />
          </IconButton>
          <Tool
            label="Next frame · →"
            icon="material-symbols:chevron-right-rounded"
            onClick={() => seek(readPlayhead() + 1 / fps)}
            size={22}
          />
          <Tool
            label="Next edit"
            icon="material-symbols:skip-next-rounded"
            onClick={() => jump('playhead.nextEdit')}
          />
        </Stack>
        <Stack direction="row" sx={{ justifySelf: 'end' }} alignItems="center">
          <Tool
            label={state?.recording ? 'Stop recording' : 'Record your voice from the playhead'}
            icon="material-symbols:mic-outline-rounded"
            active={state?.recording}
            onClick={() => void record()}
          />
          <Tool
            label="Play the marked range in a loop"
            icon="material-symbols:play-circle-outline-rounded"
            disabled={marks.from === null && marks.to === null}
            onClick={async () => {
              await pause();
              await play({
                from: (marks.from ?? 0) / TICKS,
                to: marks.to === null ? end : marks.to / TICKS + 1 / fps,
                loop: true,
              });
            }}
          />
          <Tool
            label={loop ? 'Stop looping playback' : 'Loop playback'}
            icon="material-symbols:repeat-rounded"
            active={loop}
            onClick={toggleLoop}
          />
          <Tool
            label="Full screen picture · ⌃`"
            icon="material-symbols:fullscreen-rounded"
            onClick={toggleFull}
          />
          <ViewerMenu />
        </Stack>
      </Box>
    </Stack>
  );
}
/** The engine moves its playhead and the picture follows. */
async function jump(command: string) {
  await pause();
  await run(command);
  await seek((await ask<{ playhead: number }>('state')).playhead);
}
