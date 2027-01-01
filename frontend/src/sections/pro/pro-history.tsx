// What was done, to step back and forward through, and the engine's jobs.
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';

import { PauseJob } from './pro-job-pause';
import { clean } from './pro-commands';
import { Group, useJobs, perform, useQuery } from './pro-fields';
import { Tool, PanelBar } from '../editor/editor-controls';

export function HistoryPanel() {
  const history = useQuery<{ undo: string[]; redo: string[] }>('history.list');
  const { jobs, watch } = useJobs();
  const undo = history?.undo ?? [];
  // The engine lists the next step to redo last.
  const redo = [...(history?.redo ?? [])].reverse();
  const jump = async (command: string, steps: number) => {
    // One by one: a group is an undo step of its own, so nothing in it can undo.
    for (let i = 0; i < steps; i += 1) if ((await perform(command)) === undefined) return;
  };
  const row = (name: string, key: string, current: boolean, faded: boolean, go: () => void) => (
    <ButtonBase
      key={key}
      aria-current={current ? 'step' : undefined}
      onClick={go}
      sx={{
        justifyContent: 'flex-start',
        px: 1,
        py: 0.5,
        fontSize: 13,
        borderRadius: 1,
        color: faded ? 'text.disabled' : 'text.primary',
        bgcolor: current ? 'action.selected' : 'transparent',
      }}
    >
      {clean(name)}
    </ButtonBase>
  );
  return (
    <Stack component="section" aria-label="History" sx={{ height: 1, minHeight: 0 }}>
      <PanelBar icon="material-symbols:history-rounded" title="History" />
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <Stack sx={{ px: 1, pb: 2 }}>
          {row('Start', 'start', !undo.length, false, () => void jump('edit.undo', undo.length))}
          {undo.map((name, i) =>
            row(
              name,
              `u${i}`,
              i === undo.length - 1,
              false,
              () => void jump('edit.undo', undo.length - 1 - i)
            )
          )}
          {redo.map((name, i) =>
            row(name, `r${i}`, false, true, () => void jump('edit.redo', i + 1))
          )}
        </Stack>
        <Group title="Jobs">
          {!jobs.length && (
            <Typography variant="caption" color="text.secondary">
              No jobs
            </Typography>
          )}
          {jobs.map((job) => (
            <Stack key={job.id} direction="row" alignItems="center" spacing={1}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography noWrap variant="caption" component="div">
                  {clean(job.label)}
                </Typography>
                <LinearProgress
                  aria-label={clean(job.label)}
                  variant="determinate"
                  value={job.finished ? 100 : (job.progress ?? 0) * 100}
                />
              </Box>
              {!job.finished && <PauseJob job={job} />}
              {!job.finished && (
                <Tool
                  label={`Cancel ${clean(job.label)}`}
                  icon="material-symbols:close-rounded"
                  onClick={() => void perform('jobs.cancel', { job: job.id }).then(watch)}
                />
              )}
            </Stack>
          ))}
        </Group>
      </Box>
    </Stack>
  );
}
