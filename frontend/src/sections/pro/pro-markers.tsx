// The markers of the sequence: find them, change them, go to them and take them out as text.
import type { Marker } from './engine-types';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { seconds, ticks } from './engine-types';
import { formatTime } from '../editor/editor-timeline';
import { useLabels } from './pro-labels';
import { notify, pickSave, useEngine } from './engine';
import { Tool, PanelBar } from '../editor/editor-controls';
import { Pick, Entry, perform } from './pro-fields';
import { chapters, filterMarkers } from './pro-marker-text';

const target = { target: 'program' };

function Row({
  marker,
  rate,
  labels: { colour, names },
}: {
  marker: Marker;
  rate: number;
  labels: ReturnType<typeof useLabels>;
}) {
  const id = marker.id;
  const set = (change: Record<string, unknown>) =>
    void perform('markers.edit', { ...target, marker: id, ...change });
  const at = seconds(marker.start);
  const called = marker.name || `marker at ${formatTime(at)}`;
  return (
    <Stack component="li" spacing={1} sx={{ py: 1.25, px: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Box
          aria-hidden
          sx={{
            width: 12,
            height: 12,
            flexShrink: 0,
            borderRadius: '50%',
            bgcolor: colour(marker.color),
          }}
        />
        <Button
          size="small"
          color="inherit"
          onClick={() => void perform('markers.goTo', { ...target, marker: id })}
        >
          Go to {formatTime(at)}
        </Button>
        <Box sx={{ flex: 1 }} />
        <Tool
          label={`Delete ${called}`}
          icon="material-symbols:delete-outline-rounded"
          onClick={() => void perform('markers.delete', { ...target, marker: id })}
        />
      </Stack>
      <Entry label="Name" value={marker.name} onCommit={(name) => set({ name })} />
      <Stack direction="row" spacing={1}>
        <Entry
          number
          label="Time, seconds"
          value={at.toFixed(2)}
          onCommit={(v) => v.trim() && set({ time: ticks(Math.max(0, Number(v))) })}
        />
        <Entry
          number
          label="Length, seconds"
          value={seconds(marker.duration).toFixed(2)}
          onCommit={(v) =>
            v.trim() && set({ durationFrames: Math.max(0, Math.round(Number(v) * rate)) })
          }
        />
        <Pick
          label="Colour"
          value={marker.color}
          choices={names.some(([id]) => id === marker.color) ? names : [marker.color, ...names]}
          onChange={(color) => set({ color })}
        />
      </Stack>
      <Entry
        multiline
        label="Comment"
        value={marker.comment}
        onCommit={(comment) => set({ comment })}
      />
    </Stack>
  );
}

export function MarkersPanel() {
  const { sequence } = useEngine();
  const labels = useLabels();
  const [colour, setColour] = useState('');
  const [words, setWords] = useState('');
  const [problem, setProblem] = useState<string>();
  const all = sequence?.markers ?? [];
  const shown = filterMarkers(all, colour, words);
  const rate = sequence ? sequence.settings.frame_rate.num / sequence.settings.frame_rate.den : 30;

  const copy = async () => {
    const made = chapters(
      all.map((m) => ({ start: seconds(m.start), name: m.name })),
      seconds(sequence?.duration ?? 0)
    );
    if ('problem' in made) return setProblem(made.problem);
    setProblem(undefined);
    try {
      await navigator.clipboard.writeText(made.text);
      return notify('Chapters copied');
    } catch {
      return setProblem('The chapters could not be copied. Click the button again.');
    }
  };
  const exportCsv = async () => {
    const path = await pickSave('Markers.csv', ['csv']);
    if (path) void perform('markers.exportCsv', { path });
  };
  return (
    <Stack component="section" aria-label="Markers" sx={{ height: 1, minHeight: 0 }}>
      <PanelBar icon="material-symbols:bookmark-outline-rounded" title="Markers">
        <Tool
          label="Add a marker at the playhead"
          icon="material-symbols:add-rounded"
          onClick={() => void perform('markers.add', target)}
        />
      </PanelBar>
      <Stack direction="row" spacing={1} sx={{ px: 2 }}>
        <TextField
          fullWidth
          size="small"
          label="Search markers"
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
        <Pick
          label="Show colour"
          value={colour}
          choices={[['', 'All'], ...labels.names]}
          onChange={setColour}
        />
      </Stack>
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ px: 2, py: 1 }}>
        <Button size="small" variant="outlined" disabled={!all.length} onClick={() => void copy()}>
          Copy YouTube chapters
        </Button>
        <Button size="small" disabled={!all.length} onClick={() => void exportCsv()}>
          Export CSV
        </Button>
      </Stack>
      {problem && (
        <Alert severity="info" onClose={() => setProblem(undefined)} sx={{ mx: 2 }}>
          {problem}
        </Alert>
      )}
      <Box
        component="ul"
        sx={{ flex: 1, minHeight: 0, overflow: 'auto', m: 0, p: 0, listStyle: 'none' }}
      >
        {shown.map((m) => (
          <Row key={m.id} marker={m} rate={rate} labels={labels} />
        ))}
      </Box>
      {!shown.length && (
        <Typography variant="caption" color="text.secondary" sx={{ px: 2, pb: 2 }}>
          {all.length ? 'No marker matches' : 'No markers yet. Press M to add one.'}
        </Typography>
      )}
    </Stack>
  );
}
