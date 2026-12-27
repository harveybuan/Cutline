// Turning speech to text on for live recordings: choosing a model, and downloading it once.
import { useRef, useState, useEffect } from 'react';

import {
  Link,
  Stack,
  Button,
  MenuItem,
  TextField,
  Typography,
  LinearProgress,
} from '@mui/material';

import { query } from '../pro/engine';
import { errorText } from '../studio/studio-api';
import { Sheet } from '../studio/studio-controls';
import { megabytes } from '../pro/pro-transcript-model';
import { wish, useLive } from './live';

type Model = {
  id: string;
  name: string;
  license: string;
  size: number;
  installed: boolean;
  source: string;
};
type Models = { available: boolean; default: string; models: Model[] };
type Job = {
  id: number;
  progress?: number | null;
  finished?: boolean;
  result?: { error?: string } | null;
};

const modelsOf = () => query<Models>('transcript.models');
/** Download a model and tell how far it is. Ends when it is there. */
async function download(id: string, progress: (share?: number) => void) {
  const { job } = await query<{ job?: number }>('transcript.downloadModel', {
    model: id,
    wait: false,
  });
  for (;;) {
    const mine = (await query<Job[]>('jobs.list')).find((j) => j.id === job);
    if (!mine || mine.finished) {
      const now = await modelsOf();
      if (now.models.find((m) => m.id === id)?.installed) return;
      const why = mine?.result?.error ?? 'check your connection and try again.';
      throw Error(`The download did not finish: ${why}`);
    }
    progress(mine.progress ?? undefined);
    await new Promise((resume) => setTimeout(resume, 500));
  }
}

export function SpeechSheet({ close }: { close: () => void }) {
  const { speech } = useLive();
  const [found, setFound] = useState<Models>();
  const [chosen, choose] = useState(speech);
  const [loading, setLoading] = useState(false);
  const [share, setShare] = useState<number>();
  const [error, fail] = useState('');
  const shown = useRef(true);
  useEffect(() => {
    let open = true;
    shown.current = true;
    modelsOf()
      .then((m) => open && setFound(m))
      .catch((e) => open && fail(errorText(e)));
    return () => {
      open = false;
      shown.current = false;
    };
  }, []);
  const model = found?.models.find((m) => m.id === (chosen || found.default));
  const id = model?.id;
  const turnOn = async () => {
    if (!model) return;
    fail('');
    if (model.installed) {
      wish({ speech: model.id });
      close();
      return;
    }
    setShare(undefined);
    setLoading(true);
    try {
      await download(model.id, setShare);
      // Also when the sheet was closed meanwhile.
      wish({ speech: model.id });
      if (shown.current) close();
    } catch (e) {
      fail(errorText(e));
    }
    setLoading(false);
  };
  return (
    <Sheet title="Know what is said" close={close}>
      <Typography variant="body2" color="text.secondary">
        A speech model on this Mac writes down what is said around each moment. Agents can read it,
        so they choose and name clips better. No sound leaves this Mac.
      </Typography>
      {found && !found.available && (
        <Typography variant="body2" color="warning.main">
          This copy of Cutline cannot write down speech.
        </Typography>
      )}
      {found && (
        <TextField
          select
          size="small"
          label="Speech model"
          value={id ?? ''}
          disabled={loading}
          onChange={(e) => choose(e.target.value)}
        >
          {found.models.map((m) => (
            <MenuItem key={m.id} value={m.id}>
              {m.name}, {megabytes(m.size)}
              {m.installed ? '' : ', not downloaded'}
            </MenuItem>
          ))}
        </TextField>
      )}
      {model && (
        <Typography variant="caption" color="text.secondary">
          Larger models understand more and take longer. Licence: {model.license}.{' '}
          <Link href={model.source} target="_blank" rel="noreferrer">
            Source
          </Link>
        </Typography>
      )}
      {loading && (
        <LinearProgress
          aria-label="Downloading the speech model"
          variant={share === undefined ? 'indeterminate' : 'determinate'}
          value={(share ?? 0) * 100}
        />
      )}
      {error && (
        <Typography role="alert" variant="body2" color="warning.main">
          {error}
        </Typography>
      )}
      <Stack direction="row" justifyContent="flex-end" spacing={1}>
        {speech && (
          <Button
            color="inherit"
            onClick={() => {
              wish({ speech: '' });
              close();
            }}
          >
            Turn off
          </Button>
        )}
        <Button
          variant="contained"
          disabled={!model || !found?.available || loading}
          onClick={() => void turnOn()}
        >
          {model && !model.installed ? `Download ${megabytes(model.size)}` : 'Turn on'}
        </Button>
      </Stack>
    </Sheet>
  );
}
