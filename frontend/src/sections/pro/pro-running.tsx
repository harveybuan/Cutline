// The job somebody waits for stays in sight above the timeline until it is over.
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';

import { clean } from './pro-commands';
import { PauseJob } from './pro-job-pause';
import { isAwaited } from './pro-upscale-model';
import { useJobs, perform } from './pro-fields';
import { Tool } from '../editor/editor-controls';

export function RunningJob() {
  const { jobs, watch } = useJobs();
  const running = jobs.filter((job) => !job.finished && isAwaited(job));
  const [job] = running;
  if (!job) return null;
  const done = Math.floor((job.progress ?? 0) * 100);
  const name = clean(job.label);
  return (
    <Stack
      direction="row"
      spacing={1}
      role="group"
      aria-label={name}
      alignItems="center"
      sx={{ ml: 'auto', pl: 2, pr: 0.75, minWidth: 0, flexShrink: 0, maxWidth: '60%' }}
    >
      <Typography noWrap variant="caption" title={name}>
        {name}
      </Typography>
      <LinearProgress
        value={done}
        aria-label={name}
        variant="determinate"
        sx={{ width: 90, flexShrink: 0 }}
      />
      <Typography variant="caption" sx={{ width: 30, flexShrink: 0, textAlign: 'right' }}>
        {done}%
      </Typography>
      {running.length > 1 && (
        <Typography noWrap variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
          +{running.length - 1}
        </Typography>
      )}
      <PauseJob key={job.id} job={job} />
      <Tool
        size={15}
        label={`Cancel ${name}`}
        icon="material-symbols:close-rounded"
        onClick={() => void perform('jobs.cancel', { job: job.id }).then(watch)}
      />
    </Stack>
  );
}
