// The windows of the Help menu: about Cutline, facts for a report, and newer versions.
import type { ReactNode } from 'react';
import type { Link } from './pro-help-actions';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';

import { Icon } from 'src/ui/icon';

import { Learn } from './pro-learn';
import { openLink } from './pro-help-actions';
import { ask, notify } from './engine';
import { clean } from './pro-commands';
import { Sheet } from '../studio/studio-controls';
import { call, errorText } from '../studio/studio-api';
import { cancel, install, useUpdate, type Facts } from '../studio/update';

const Out = ({ to, children }: { to: Link; children: ReactNode }) => (
  <Button
    size="small"
    onClick={() => openLink(to)}
    endIcon={<Icon icon="material-symbols:open-in-new-rounded" width={14} />}
  >
    {children}
  </Button>
);

type System = { Version: string; Lines: string[] };
type Report = {
  checks: { name: string; ok: boolean; detail: string }[];
  decoders: string[];
  containers: string[];
  exportFormats: { format: string; available: boolean }[];
  speechToText: boolean;
};
function useAsked<T>(question: () => Promise<T>) {
  const [answer, setAnswer] = useState<T>();
  const [failed, setFailed] = useState('');
  const [first] = useState(() => question);
  useEffect(() => {
    let open = true;
    first()
      .then((a) => open && setAnswer(a))
      .catch((e) => open && setFailed(errorText(e)));
    return () => {
      open = false;
    };
  }, [first]);
  return { answer, failed };
}
const system = () => call<System>('system_info');

export function HelpWindow({ close }: { close: () => void }) {
  return (
    <Sheet title="Cutline help" close={close}>
      <Box sx={{ maxHeight: '55vh', overflow: 'auto', mx: -2 }}>
        <Learn />
      </Box>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Out to="code">Everything about Cutline on GitHub</Out>
        <Out to="issues">Report a problem</Out>
      </Stack>
    </Sheet>
  );
}

export function AboutWindow({ close }: { close: () => void }) {
  const { answer } = useAsked(system);
  return (
    <Sheet title="About Cutline" close={close}>
      <Stack direction="row" spacing={2} alignItems="center">
        <Box component="img" src="/cutline.svg" width={56} alt="" />
        <Box>
          <Typography variant="h6">Cutline</Typography>
          <Typography variant="body2" color="text.secondary">
            {answer ? `Version ${answer.Version}` : 'Local-first video editing for macOS'}
          </Typography>
        </Box>
      </Stack>
      <Typography variant="body2">Free software under the MIT licence.</Typography>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Out to="code">Cutline on GitHub</Out>
        <Out to="licences">Open source licences</Out>
      </Stack>
    </Sheet>
  );
}

export function SystemWindow({ close }: { close: () => void }) {
  const { answer, failed } = useAsked(system);
  const text = answer && [`Cutline ${answer.Version}`, ...answer.Lines].join('\n');
  return (
    <Sheet title="System info" close={close}>
      <Typography variant="body2" color="text.secondary">
        For a report about a problem. It does not name you, your Mac or your files.
      </Typography>
      {failed && <Typography color="error">{failed}</Typography>}
      <Box
        component="pre"
        translate="no"
        sx={{ m: 0, fontSize: 13, userSelect: 'text', whiteSpace: 'pre-wrap' }}
      >
        {text}
      </Box>
      <Button
        variant="outlined"
        disabled={!text}
        onClick={() =>
          void navigator.clipboard.writeText(text!).then(
            () => notify('Copied'),
            () => notify('It could not be copied. Select the text instead.', true)
          )
        }
      >
        Copy
      </Button>
    </Sheet>
  );
}

export function ReportWindow({ close }: { close: () => void }) {
  const { answer, failed } = useAsked(() => ask<Report>('system'));
  const list = (label: string, names: string[]) => (
    <Box>
      <Typography variant="subtitle2">{label}</Typography>
      <Typography variant="body2" color="text.secondary" translate="no">
        {names.join(', ')}
      </Typography>
    </Box>
  );
  return (
    <Sheet title="What this Mac can do" close={close}>
      {failed && <Typography color="error">{failed}</Typography>}
      {answer && (
        <>
          {answer.checks.map((check) => (
            <Stack key={check.name} direction="row" spacing={1} alignItems="center">
              <Icon
                icon={
                  check.ok
                    ? 'material-symbols:check-circle-outline-rounded'
                    : 'material-symbols:info-outline-rounded'
                }
                width={18}
                sx={{ color: check.ok ? 'success.main' : 'warning.main' }}
              />
              <Typography variant="body2">
                {check.name}: {clean(check.detail)}
              </Typography>
            </Stack>
          ))}
          {list('Reads', answer.decoders)}
          {list('Opens', answer.containers)}
          {list(
            'Exports',
            answer.exportFormats.filter((f) => f.available).map((f) => f.format)
          )}
          {answer.exportFormats.some((f) => !f.available) &&
            list(
              'Not on this Mac',
              answer.exportFormats.filter((f) => !f.available).map((f) => f.format)
            )}
        </>
      )}
    </Sheet>
  );
}

export function UpdateWindow({ close, facts }: { close: () => void; facts: () => Promise<Facts> }) {
  const { answer, asking, failed, stage, percent } = useUpdate();
  const newer = answer?.Newer;
  return (
    // While it downloads or installs the window stays, so nothing is edited meanwhile.
    <Sheet title="Newer versions" close={() => stage === 'idle' && close()}>
      <Typography variant="body2" role="status">
        {stage === 'installing'
          ? 'Installing. Cutline starts again by itself.'
          : asking
            ? 'Asking GitHub…'
            : newer
              ? `Cutline ${newer} is out. You have ${answer.Version}.`
              : failed || !answer
                ? ''
                : `You have the newest version, ${answer.Version}.`}
      </Typography>
      {failed && (
        <Typography variant="body2" color="error" role="alert">
          {failed}
        </Typography>
      )}
      {newer && answer.Notes && (
        <Box
          component="pre"
          translate="no"
          sx={{
            m: 0,
            fontFamily: 'inherit',
            fontSize: 13,
            maxHeight: '35vh',
            overflow: 'auto',
            userSelect: 'text',
            whiteSpace: 'pre-wrap',
          }}
        >
          {answer.Notes}
        </Box>
      )}
      {newer && (
        <Typography variant="body2" color="text.secondary">
          {answer.Off ??
            'Cutline starts again afterwards, which closes the terminal and any agent in it. It is not signed by Apple, so macOS may ask again for folders and the microphone.'}
        </Typography>
      )}
      {stage !== 'idle' && (
        <LinearProgress
          variant={stage === 'downloading' && percent ? 'determinate' : 'indeterminate'}
          value={percent}
        />
      )}
      <Stack direction="row" flexWrap="wrap" gap={1}>
        {newer && !answer.Off && stage === 'idle' && (
          <Button variant="contained" color="primary" onClick={() => void install(facts)}>
            Update
          </Button>
        )}
        {stage === 'downloading' && (
          <Button color="inherit" onClick={() => void cancel()}>
            Cancel
          </Button>
        )}
        {stage === 'idle' && <Out to="releases">All versions</Out>}
      </Stack>
    </Sheet>
  );
}
