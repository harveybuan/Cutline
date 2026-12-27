import { useForm } from 'react-hook-form';
import { useState, useEffect } from 'react';

import { Box, Alert, Stack, Button, Divider, Typography } from '@mui/material';

import { Form, FormField } from 'src/ui/form';
import { AppearanceFields } from 'src/ui/appearance-fields';

import { Sheet } from '../studio-controls';
import { channel, settings, errorText, type Channel, type Credentials } from '../studio-api';

export function Settings({ close }: { close: () => void }) {
  const [config, setConfig] = useState<Credentials>();
  const [account, setAccount] = useState<Channel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const methods = useForm({ defaultValues: { client: '', secret: '' } });
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void run(async () => {
      setConfig(await settings());
      setAccount(await channel());
    });
  }, []);
  const save = methods.handleSubmit((values) =>
    run(async () => {
      setConfig(
        await settings({
          client: values.client.trim(),
          secret: values.secret.trim(),
        })
      );
      methods.reset();
    })
  );
  return (
    <Sheet title="Settings" close={close}>
      <AppearanceFields />
      <Divider />
      <Typography variant="subtitle2">YouTube</Typography>
      <Typography variant="body2" color="text.secondary">
        Only needed to upload to your channel. Use a Google Cloud project with YouTube Data API v3
        enabled. Credentials are kept in macOS Keychain.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      <Form methods={methods} onSubmit={save}>
        <Stack spacing={2}>
          <FormField
            size="small"
            name="client"
            label="Desktop OAuth client ID"
            autoComplete="off"
            disabled={!!account}
          />
          <FormField
            size="small"
            name="secret"
            label="Desktop OAuth client secret"
            type="password"
            autoComplete="off"
            disabled={!!account}
            helperText={
              config?.Upload
                ? 'Desktop credentials configured.'
                : 'Only required for channel uploads.'
            }
          />
          <Stack direction="row" spacing={1}>
            <Button variant="contained" color="primary" type="submit" disabled={busy}>
              Save credentials
            </Button>
            <Button
              disabled={busy || !!account || !config?.Upload}
              color="inherit"
              onClick={() =>
                run(async () => {
                  setConfig(await settings(undefined, true));
                  methods.reset();
                })
              }
            >
              Clear saved credentials
            </Button>
          </Stack>
        </Stack>
      </Form>
      <Box
        sx={{
          borderTop: '1px solid',
          borderColor: 'divider',
          pt: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Typography variant="subtitle2">
          {account ? account.Name : 'No channel connected'}
        </Typography>
        <Button
          variant="outlined"
          disabled={busy || (!account && !config?.Upload)}
          onClick={() =>
            run(async () => {
              try {
                setAccount(await channel(account ? 'disconnect' : 'connect'));
              } finally {
                setAccount(await channel());
              }
            })
          }
        >
          {account ? 'Disconnect' : 'Connect channel'}
        </Button>
      </Box>
      <Typography variant="caption" color="text.secondary">
        Channel sign-in opens in your default browser. Checking or saving credentials never
        publishes a video.
      </Typography>
    </Sheet>
  );
}
