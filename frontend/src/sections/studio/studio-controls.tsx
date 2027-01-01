import type { ReactNode } from 'react';
import type { IconName } from 'src/ui/icon';

import {
  Box,
  Stack,
  Button,
  Dialog,
  Tooltip,
  IconButton,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@mui/material';

import { Icon } from 'src/ui/icon';

export function Action({
  icon,
  label,
  action,
  disabled = false,
}: {
  icon: IconName;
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
          <Icon icon={icon} width={20} />
        </IconButton>
      </span>
    </Tooltip>
  );
}
export function Sheet({
  title,
  close,
  children,
  actions,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  /** Buttons that stay in sight when the rest is taller than the window. */
  actions?: ReactNode;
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
      {actions && <DialogActions sx={{ px: 3, py: 2 }}>{actions}</DialogActions>}
    </Dialog>
  );
}
/** Download a file the user may use, from its direct address. */
export function LinkField({
  onPick,
  disabled = false,
}: {
  onPick: (url: string) => void;
  disabled?: boolean;
}) {
  return (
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
  );
}
