// The export queue as a list, and the choice of several sequences to export at once.
import type { BinItem } from './engine-types';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormGroup from '@mui/material/FormGroup';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';
import FormControlLabel from '@mui/material/FormControlLabel';

import { useEngine } from './engine';
import { statusText } from './pro-export-queue';
import {
  stop,
  move,
  start,
  retry,
  cancel,
  remove,
  useQueue,
  clearFinished,
} from './pro-export-run';

export function QueueList() {
  const { jobs, on } = useQueue();
  const waiting = jobs.filter((j) => j.status === 'waiting');
  if (!jobs.length)
    return (
      <Typography variant="body2" color="text.secondary">
        Nothing is queued. “Add to queue” keeps an export here to run later.
      </Typography>
    );
  return (
    <Stack spacing={1.5}>
      <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {jobs.map((job) => {
          const does = (label: string, action: () => void, disabled = false) => (
            <Button
              size="small"
              disabled={disabled}
              aria-label={`${label}: ${job.name}`}
              onClick={action}
            >
              {label}
            </Button>
          );
          return (
            <Box component="li" key={job.key}>
              <Typography translate="no" variant="body2" noWrap title={job.path}>
                {job.name} → {job.path}
              </Typography>
              {job.status === 'running' && (
                <LinearProgress
                  variant="determinate"
                  value={job.progress * 100}
                  aria-label={`Progress of ${job.name}`}
                />
              )}
              <Typography
                variant="caption"
                color={job.status === 'failed' ? 'error' : 'text.secondary'}
                sx={{ overflowWrap: 'anywhere' }}
              >
                {statusText(job)}
              </Typography>
              <Box>
                {job.status === 'running' && does('Cancel', () => cancel(job.key))}
                {job.status === 'waiting' && (
                  <>
                    {does('Up', () => move(job.key, -1), waiting[0] === job)}
                    {does('Down', () => move(job.key, 1), waiting.at(-1) === job)}
                  </>
                )}
                {(job.status === 'failed' || job.status === 'cancelled') &&
                  does('Retry', () => retry(job.key))}
                {job.status !== 'running' && does('Remove', () => remove(job.key))}
              </Box>
            </Box>
          );
        })}
      </Stack>
      <Stack direction="row" spacing={1}>
        {on ? (
          <Button variant="outlined" onClick={stop}>
            Stop after this one
          </Button>
        ) : (
          <Button variant="outlined" onClick={start} disabled={!waiting.length}>
            Start queue
          </Button>
        )}
        <Button
          color="inherit"
          onClick={clearFinished}
          disabled={jobs.every((j) => j.status === 'waiting' || j.status === 'running')}
        >
          Clear finished
        </Button>
      </Stack>
    </Stack>
  );
}

export const sequencesIn = (items: BinItem[]): BinItem[] =>
  items.flatMap((item) => [
    ...(item.type === 'Sequence' ? [item] : []),
    ...sequencesIn(item.children ?? []),
  ]);

export function Batch({ onExport }: { onExport: (list: BinItem[]) => Promise<void> }) {
  const { project } = useEngine();
  const all = sequencesIn(project?.root.children ?? []);
  const [chosen, setChosen] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const list = all.filter((s) => chosen.includes(s.item));
  return (
    <Stack spacing={1}>
      <Typography variant="caption" color="text.secondary">
        Each sequence becomes its own file in a folder you choose, with the settings above. Marks
        set in the preview are not used. Existing files are kept.
      </Typography>
      <FormGroup>
        {all.map((sequence) => (
          <FormControlLabel
            key={sequence.item}
            label={sequence.name}
            control={
              <Checkbox
                checked={chosen.includes(sequence.item)}
                onChange={(event) =>
                  setChosen((old) =>
                    event.target.checked
                      ? [...old, sequence.item]
                      : old.filter((id) => id !== sequence.item)
                  )
                }
              />
            }
          />
        ))}
      </FormGroup>
      <Stack direction="row" spacing={1}>
        <Button size="small" onClick={() => setChosen(all.map((s) => s.item))}>
          Choose all
        </Button>
        <Button
          size="small"
          variant="outlined"
          disabled={!list.length || busy}
          onClick={() => {
            setBusy(true);
            void onExport(list).finally(() => setBusy(false));
          }}
        >
          Export chosen…
        </Button>
      </Stack>
    </Stack>
  );
}
