import type { ReactNode } from 'react';
import type { IconifyName } from 'src/components/iconify';

import {
  Box,
  Stack,
  Button,
  Dialog,
  Tooltip,
  IconButton,
  DialogTitle,
  DialogContent,
} from '@mui/material';

import { Iconify } from 'src/components/iconify';

export function Action({
  icon,
  label,
  action,
  disabled = false,
}: {
  icon: IconifyName;
  label: string;
  action: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip title={label}>
      <span>
        <IconButton
          size="small"
          aria-label={label}
          disabled={disabled}
          onClick={action}
          sx={{ borderRadius: 1, width: 32, height: 32, color: 'text.secondary' }}
        >
          <Iconify icon={icon} width={20} />
        </IconButton>
      </span>
    </Tooltip>
  );
}
export function Sheet({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog open onClose={close} fullWidth maxWidth={wide ? 'md' : 'sm'} transitionDuration={150}>
      <DialogTitle
        sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
      >
        {title}
        <Action icon="material-symbols:close-rounded" label="Close" action={close} />
      </DialogTitle>
      <DialogContent sx={{ pb: 3 }}>
        <Stack spacing={2.25} sx={{ pt: 1 }}>
          {children}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
export function OriginalPicker({
  onPick,
  disabled = false,
}: {
  onPick: (url?: string) => void;
  disabled?: boolean;
}) {
  return (
    <Stack spacing={2}>
      <Button
        disabled={disabled}
        variant="contained"
        color="primary"
        size="large"
        startIcon={<Iconify icon="material-symbols:folder-open-rounded" />}
        onClick={() => onPick()}
      >
        Choose original on Mac
      </Button>
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          onPick(String(new FormData(e.currentTarget).get('link')).trim());
        }}
        sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
      >
        <Box
          component="input"
          required
          type="url"
          pattern="https://.*"
          name="link"
          aria-label="Direct HTTPS file URL"
          placeholder="https://…/original.mp4"
          sx={{
            flex: 1,
            minWidth: 0,
            font: 'inherit',
            fontSize: 14,
            color: 'text.primary',
            bgcolor: 'background.default',
            borderRadius: 1,
            border: '1px solid',
            borderColor: 'divider',
            p: 1.25,
          }}
        />
        <Button disabled={disabled} type="submit" variant="outlined">
          Download
        </Button>
      </Box>
    </Stack>
  );
}
