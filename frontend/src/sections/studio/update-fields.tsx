// The switch for looking for newer versions, shown with the other choices in both settings windows.
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { check, choose, useUpdate } from './update';

export function UpdateFields() {
  const { auto } = useUpdate();
  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
        <FormControlLabel
          label="Look for a newer version once a day"
          control={
            <Switch
              checked={auto}
              onChange={(e) => {
                choose({ auto: e.target.checked });
                void check(false);
              }}
            />
          }
        />
        <Button
          color="inherit"
          variant="outlined"
          size="small"
          onClick={() => window.dispatchEvent(new CustomEvent('cutline-update'))}
        >
          Look now
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        This asks GitHub. Nothing about your projects or media is sent.
      </Typography>
    </Box>
  );
}
