// Choosing the speech model and language, what it will cost, and the work while it runs.
import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';

import { Check } from './pro-graphics-controls';
import { Pick, Group, useJobs, perform, useQuery } from './pro-fields';
import { costOf, LANGUAGES, megabytes } from './pro-transcript-model';

type Model = {
  id: string;
  name: string;
  license: string;
  size: number;
  installed: boolean;
  source: string;
};

export function Setup({ finished }: { finished: () => void }) {
  const [again, setAgain] = useState(0);
  const models = useQuery<{ available: boolean; default: string; models: Model[] }>(
    'transcript.models',
    {},
    again
  );
  const { jobs, watch } = useJobs();
  const [chosen, setChosen] = useState('');
  const [language, setLanguage] = useState('auto');
  const [speakers, setSpeakers] = useState('');
  const [inOut, setInOut] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const done = jobs.filter((j) => j.finished).length;
  useEffect(() => {
    setAgain((n) => n + 1);
    finished();
    // Only when another job has finished.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  const model = models?.models.find((m) => m.id === (chosen || models.default));
  const running = jobs.filter((j) => !j.finished);
  const asked = {
    ...(model && { model: model.id }),
    language,
    ...(speakers && { diarize: speakers === 'yes' }),
    ...(inOut && { inOut }),
  };
  const cost = costOf(useQuery('transcript.plan', asked, again));
  const remove = async (id: string) => {
    setRemoving(undefined);
    if ((await perform('transcript.removeModel', { model: id })) !== undefined)
      setAgain((n) => n + 1);
  };
  return (
    <Group title="Speech to text">
      {models && !models.available && (
        <Typography variant="caption" color="warning.main">
          This build cannot transcribe.
        </Typography>
      )}
      <Pick
        label="Model"
        value={model?.id ?? ''}
        choices={
          models?.models.map((m) => [
            m.id,
            `${m.name}, ${megabytes(m.size)}${m.installed ? '' : ', not downloaded'}`,
          ]) ?? []
        }
        onChange={setChosen}
      />
      {model && (
        <Typography variant="caption" color="text.secondary">
          Licence: {model.license}.{' '}
          <Link href={model.source} target="_blank" rel="noreferrer">
            Source
          </Link>
        </Typography>
      )}
      {model && !model.installed && (
        <Button
          variant="outlined"
          disabled={!models?.available || running.length > 0}
          onClick={() =>
            void perform('transcript.downloadModel', { model: model.id, wait: false }).then(watch)
          }
        >
          Download {megabytes(model.size)}
        </Button>
      )}
      {model?.installed && removing !== model.id && (
        <Button size="small" disabled={running.length > 0} onClick={() => setRemoving(model.id)}>
          Remove the downloaded model
        </Button>
      )}
      {model?.installed && removing === model.id && (
        <Stack direction="row" flexWrap="wrap" alignItems="center" gap={1}>
          <Typography variant="caption">
            Remove {model.name}? To use it again you would download {megabytes(model.size)} again.
          </Typography>
          <Button size="small" color="error" onClick={() => void remove(model.id)}>
            Remove it
          </Button>
          <Button size="small" onClick={() => setRemoving(undefined)}>
            Keep it
          </Button>
        </Stack>
      )}
      <Pick label="Spoken language" value={language} choices={LANGUAGES} onChange={setLanguage} />
      <Pick
        label="Tell speakers apart"
        value={speakers}
        choices={[
          ['', 'As set in Settings'],
          ['yes', 'Yes'],
          ['no', 'No'],
        ]}
        onChange={setSpeakers}
      />
      <Check label="Only between the in and out marks" checked={inOut} onChange={setInOut} />
      {cost && (
        <Typography variant="caption" color="text.secondary">
          {cost}
        </Typography>
      )}
      <Button
        variant="contained"
        disabled={!models?.available || !model?.installed || running.length > 0}
        onClick={() => void perform('transcript.generate', { ...asked, wait: false }).then(watch)}
      >
        Transcribe
      </Button>
      {running.map((job) => (
        <Box key={job.id}>
          <Typography variant="caption">{job.label}</Typography>
          <LinearProgress
            aria-label={job.label}
            variant="determinate"
            value={(job.progress ?? 0) * 100}
          />
          <Button
            size="small"
            onClick={() => void perform('jobs.cancel', { job: job.id }).then(watch)}
          >
            Cancel
          </Button>
        </Box>
      ))}
    </Group>
  );
}
