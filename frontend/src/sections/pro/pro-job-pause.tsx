// Lets a long job wait while the Mac is needed for something else, and go on later.
import { useState, useEffect } from 'react';

import Button from '@mui/material/Button';

import { ask, plain, notify } from './engine';
import { isUpscale } from './pro-upscale-model';
import { errorText } from '../studio/studio-api';

/** Nothing for jobs that cannot wait. */
export function PauseJob({ job }: { job: { id: number; label: string } }) {
  const able = isUpscale(job);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!able) return;
    ask<{ paused: boolean }>('upscale.pause', { job: job.id })
      .then((now) => setPaused(now.paused))
      .catch(() => {});
  }, [able, job.id]);
  if (!able) return null;
  const turn = async () => {
    try {
      setPaused(
        (await ask<{ paused: boolean }>('upscale.pause', { job: job.id, on: !paused })).paused
      );
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  return (
    <Button
      size="small"
      color="inherit"
      onClick={() => void turn()}
      sx={{ py: 0, minWidth: 0, fontSize: 12 }}
    >
      {paused ? 'Go on' : 'Pause'}
    </Button>
  );
}
