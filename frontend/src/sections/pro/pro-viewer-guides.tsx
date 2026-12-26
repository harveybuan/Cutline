// A guide typed as a number, and sets of guides saved under a name.
import type { Guide } from './pro-viewer-math';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { Pick } from './pro-fields';
import { useEngine } from './engine';
import { Tool } from '../editor/editor-controls';
import { newGuide, saveTemplate } from './pro-viewer-math';
import { useViewer, setViewer, readViewer, useTemplates, setTemplates } from './pro-viewer';

export function GuideSets() {
  const { sequence } = useEngine();
  const { guides } = useViewer();
  const sets = useTemplates();
  const [axis, setAxis] = useState<Guide['axis']>('x');
  const [at, setAt] = useState('');
  const [name, setName] = useState('');
  const size = sequence?.settings ?? { width: 1920, height: 1080 };
  const guide = newGuide(axis, at, size);
  return (
    <Stack spacing={1.25}>
      <Stack
        component="form"
        direction="row"
        spacing={1}
        onSubmit={(e) => {
          e.preventDefault();
          if (guide) setViewer({ guides: [...readViewer().guides, guide] });
        }}
      >
        <Pick
          label="Guide"
          value={axis}
          choices={[
            ['x', 'Vertical'],
            ['y', 'Horizontal'],
          ]}
          onChange={(next) => setAxis(next as Guide['axis'])}
        />
        <TextField
          size="small"
          label="Pixel"
          value={at}
          error={!!at && !guide}
          onChange={(e) => setAt(e.target.value)}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
        />
        <Button type="submit" size="small" disabled={!guide}>
          Add
        </Button>
      </Stack>
      <Stack
        component="form"
        direction="row"
        spacing={1}
        onSubmit={(e) => {
          e.preventDefault();
          setTemplates(saveTemplate(sets, name, guides));
          setName('');
        }}
      >
        <TextField
          fullWidth
          size="small"
          label="Name for these guides"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" size="small" disabled={!name.trim() || !guides.length}>
          Save
        </Button>
      </Stack>
      {sets.map((set) => (
        <Stack key={set.name} direction="row" alignItems="center" spacing={1}>
          <Typography variant="body2" noWrap sx={{ flex: 1, fontSize: 12 }}>
            {set.name}
          </Typography>
          <Button
            size="small"
            aria-label={'Apply the guides ' + set.name}
            onClick={() => setViewer({ guides: set.guides })}
          >
            Apply
          </Button>
          <Tool
            label={'Delete the guides ' + set.name}
            icon="material-symbols:delete-outline-rounded"
            onClick={() => setTemplates(sets.filter((s) => s.name !== set.name))}
          />
        </Stack>
      ))}
    </Stack>
  );
}
