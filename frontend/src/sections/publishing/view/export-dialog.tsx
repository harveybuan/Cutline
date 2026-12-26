import type { Asset, Project } from '../../studio/types';
import type { Channel, Publish, Receipt } from '../../studio/studio-api';

import { useForm } from 'react-hook-form';
import { useState, useEffect } from 'react';

import {
  Box,
  Alert,
  Stack,
  Button,
  MenuItem,
  TextField,
  Typography,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';

import { Icon } from 'src/ui/icon';
import { Form, FormField } from 'src/ui/form';

import { Sheet } from '../../studio/studio-controls';
import { duration, timecode, prepareRender } from '../../studio/project';
import { call, media, channel, projects, errorText } from '../../studio/studio-api';

type Props = {
  project: Project;
  /** YouTube videos in this edit that still need the user's own file. */
  missing: Asset[];
  onLink: (assetId: string) => void;
  /** Where the file of each asset is. */
  files: Record<string, string>;
  /** Files that may be the right one for a missing asset. */
  found: Record<string, string>;
  busy: boolean;
  receipt?: Receipt;
  close: () => void;
  settings: () => void;
  run: (p: Project, format: string, publish?: Publish, existing?: Receipt) => void;
};
export function ExportDialog({
  project,
  missing,
  onLink,
  files,
  found,
  busy,
  receipt,
  close,
  settings,
  run,
}: Props) {
  const [review, setReview] = useState(receipt);
  const [previous, setPrevious] = useState<Receipt[]>([]);
  const [format, setFormat] = useState('mp4');
  const [mode, setMode] = useState(project.In || project.Out ? 'selection' : 'timeline');
  const [upload, setUpload] = useState(false);
  const [account, setAccount] = useState<Channel | null>();
  const [error, setError] = useState('');
  const methods = useForm({
    defaultValues: { title: project.Name, description: '', privacy: 'private', audience: '' },
  });
  useEffect(() => {
    projects<Receipt[]>('renders', project.Id)
      .then(setPrevious)
      .catch((e) => setError(errorText(e)));
  }, [project.Id]);
  useEffect(() => {
    if (upload)
      channel()
        .then(setAccount)
        .catch((e) => setError(errorText(e)));
  }, [upload]);
  const cut = prepareRender(project, mode);
  const seconds = (cut.Out || duration(cut)) - cut.In;
  const submit = methods.handleSubmit(({ title, description, privacy, audience }) => {
    if (upload && (!account || !title.trim() || !audience)) {
      setError('Confirm your channel, title and audience.');
      return;
    }
    run(
      cut,
      format,
      upload && account
        ? { title, description, privacy, channelId: account.Id, madeForKids: audience === 'yes' }
        : undefined,
      review
    );
  });
  if (!review && missing.length)
    return (
      <Sheet title="Export project" close={close}>
        <Typography variant="body2" color="text.secondary">
          {busy
            ? 'Getting your footage ready…'
            : missing.every((a) => found[a.Id])
              ? 'Cutline found a file on your Mac that looks right. Check it once and export.'
              : 'Cutline found no file of this video in Downloads, Movies or Desktop. YouTube only ' +
                'plays it and does not hand over a file, so choose your own copy once. Next time ' +
                'it is found by itself if it is in one of those folders.'}
        </Typography>
        {missing.map((asset) => (
          <Stack key={asset.Id} direction="row" alignItems="center" spacing={1.5}>
            <Icon
              icon="material-symbols:smart-display-rounded"
              sx={{ color: 'text.secondary', flexShrink: 0 }}
            />
            <Typography translate="no" variant="subtitle2" noWrap sx={{ flex: 1 }}>
              {asset.Name}
            </Typography>
            <Button
              variant="contained"
              color="primary"
              disabled={busy}
              onClick={() => onLink(asset.Id)}
            >
              {found[asset.Id] ? 'Check file' : 'Choose file'}
            </Button>
          </Stack>
        ))}
        <Typography variant="body2" color="text.secondary">
          Next, pick MP4 or MP3 and where to save it. This edit is {timecode(seconds)} long
          {' • ' + cut.Width + ' × ' + cut.Height}.
        </Typography>
        <Stack direction="row" justifyContent="flex-end" spacing={1}>
          <Button color="inherit" onClick={close}>
            Cancel
          </Button>
          <Button variant="contained" color="primary" disabled>
            Choose location & export
          </Button>
        </Stack>
      </Sheet>
    );
  return (
    <Sheet title={review ? 'Review export' : 'Export project'} close={close}>
      {error && <Alert severity="error">{error}</Alert>}
      {review ? (
        <>
          <Box
            component={review.Path.endsWith('.mp4') ? 'video' : 'audio'}
            src={media(review.Path)}
            controls
            sx={{ width: 1, maxHeight: 250, borderRadius: 1 }}
          />
          <Stack direction="row" alignItems="center" spacing={2}>
            <Typography variant="subtitle2" noWrap sx={{ flex: 1 }}>
              {review.Path.split('/').pop()}
            </Typography>
            <Button
              onClick={() => call('reveal', { id: review.Id }).catch((e) => setError(errorText(e)))}
            >
              Show in Finder
            </Button>
            <Button
              onClick={() => {
                setReview(undefined);
                setUpload(false);
              }}
            >
              New export
            </Button>
          </Stack>
        </>
      ) : (
        <>
          <Stack direction="row" spacing={2} alignItems="center">
            <ToggleButtonGroup
              value={format}
              exclusive
              onChange={(_, v) => {
                if (v) {
                  setFormat(v);
                  if (v === 'mp3') setUpload(false);
                }
              }}
              color="primary"
            >
              <ToggleButton value="mp4">MP4 video</ToggleButton>
              <ToggleButton value="mp3">MP3 audio</ToggleButton>
            </ToggleButtonGroup>
            <Typography variant="body2" color="text.secondary">
              {timecode(seconds)} {format === 'mp4' && ' • ' + cut.Width + ' × ' + cut.Height}
            </Typography>
          </Stack>
          <TextField
            select
            label="Export range"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <MenuItem value="timeline">Entire timeline</MenuItem>
            <MenuItem value="selection">
              Marked range · {timecode(project.In)} – {timecode(project.Out || duration(project))}
            </MenuItem>
            {project.Assets.map((a) => (
              <MenuItem value={a.Id} key={a.Id}>
                Original · {a.Name}
              </MenuItem>
            ))}
          </TextField>
          {project.Assets.filter((a) => a.YouTube && files[a.Id]).map((a) => (
            <Stack key={a.Id} direction="row" alignItems="center" spacing={1}>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1 }}>
                {a.Name} uses {files[a.Id].split('/').pop()}
              </Typography>
              <Button size="small" color="inherit" disabled={busy} onClick={() => onLink(a.Id)}>
                Change
              </Button>
            </Stack>
          ))}
          {previous.length > 0 && (
            <TextField
              select
              value=""
              label="Review a previous export"
              onChange={(e) => {
                setReview(previous.find((r) => r.Id === e.target.value));
                setUpload(false);
              }}
            >
              {previous.map((r) => (
                <MenuItem value={r.Id} key={r.Id}>
                  {r.Path.split('/').pop()}
                </MenuItem>
              ))}
            </TextField>
          )}
        </>
      )}
      {(review ? review.Path.endsWith('.mp4') : format === 'mp4') && (
        <Button
          color={upload ? 'primary' : 'inherit'}
          variant={upload ? 'soft' : 'outlined'}
          startIcon={<Icon icon="material-symbols:video-call-outline-rounded" />}
          onClick={() => setUpload(!upload)}
        >
          {upload
            ? 'Cancel YouTube upload'
            : review
              ? 'Upload to YouTube'
              : 'Export & Upload to YouTube'}
        </Button>
      )}
      {upload &&
        (!account ? (
          <Alert severity="info" action={<Button onClick={settings}>Settings</Button>}>
            Connect a YouTube channel before uploading.
          </Alert>
        ) : (
          <Form methods={methods} onSubmit={submit}>
            <Stack spacing={2}>
              <Typography variant="subtitle2">Upload to {account.Name}</Typography>
              <FormField name="title" label="Title" required inputProps={{ maxLength: 100 }} />
              <FormField name="description" label="Description" multiline minRows={2} />
              <Stack direction="row" spacing={1}>
                <FormField select name="privacy" label="Visibility">
                  {['Private', 'Unlisted', 'Public'].map((v) => (
                    <MenuItem key={v} value={v.toLowerCase()}>
                      {v}
                    </MenuItem>
                  ))}
                </FormField>
                <FormField select name="audience" label="Made for kids?" required>
                  <MenuItem value="yes">Yes</MenuItem>
                  <MenuItem value="no">No</MenuItem>
                </FormField>
              </Stack>
              <Alert severity="info">
                Only upload content you have the right to publish. YouTube’s Terms of Service and
                Community Guidelines apply.
              </Alert>
            </Stack>
          </Form>
        ))}
      <Stack direction="row" justifyContent="flex-end" spacing={1}>
        <Button color="inherit" onClick={close}>
          {review ? 'Done' : 'Cancel'}
        </Button>
        {(!review || upload) && (
          <Button
            variant="contained"
            color="primary"
            disabled={upload && !account}
            onClick={() => submit()}
          >
            {upload
              ? review
                ? 'Confirm upload'
                : 'Confirm export & upload'
              : 'Choose location & export'}
          </Button>
        )}
      </Stack>
    </Sheet>
  );
}
