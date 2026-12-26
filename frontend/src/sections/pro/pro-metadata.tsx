// What is known about the selected clip or a file, and the notes on the whole project.
import type { BinItem } from './engine-types';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { useEngine } from './engine';
import { filesOf } from './pro-tree';
import { useLabels } from './pro-labels';
import { clean, isAppDetail } from './pro-commands';
import { PanelBar } from '../editor/editor-controls';
import { Pick, Entry, Group, perform, useQuery } from './pro-fields';

type Field = { id: string; name: string; section: string; value: string; editable: boolean };
type Details = { name: string; fields: Field[] };
const MANY = ['Description', 'Comment', 'Log Note'];

function Fields({ target }: { target: { clip: number } | { item: number } }) {
  const details = useQuery<Details>('metadata.get', target);
  const { names } = useLabels();
  const fields = (details?.fields ?? []).filter((f) => !isAppDetail(f.id) && !isAppDetail(f.name));
  const set = (field: string, value: string) =>
    void perform('metadata.set', { ...target, field, value });
  return (
    <>
      {[...new Set(fields.map((f) => f.section))].map((section) => (
        <Group key={section} title={section}>
          {fields
            .filter((f) => f.section === section)
            .map((f) => {
              if (!f.editable)
                return (
                  <Stack key={f.id} direction="row" spacing={1} sx={{ fontSize: 12 }}>
                    <Box sx={{ width: 100, flexShrink: 0, color: 'text.secondary' }}>{f.name}</Box>
                    <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{f.value}</Box>
                  </Stack>
                );
              if (f.id === 'Label')
                return (
                  <Pick
                    key={f.id}
                    label={f.name}
                    value={f.value}
                    choices={names.some(([id]) => id === f.value) ? names : [f.value, ...names]}
                    onChange={(value) => set(f.id, value)}
                  />
                );
              return (
                <Entry
                  key={f.id}
                  label={f.name}
                  multiline={MANY.includes(f.id)}
                  value={f.value}
                  onCommit={(value) => set(f.id, value)}
                />
              );
            })}
        </Group>
      ))}
    </>
  );
}

/** One detail written on every selected clip's file at once. */
function Several({ items }: { items: number[] }) {
  const [field, setField] = useState('Scene');
  const [value, setValue] = useState('');
  return (
    <Group title={`All ${items.length} selected files`}>
      <Pick
        label="Detail"
        value={field}
        choices={['Scene', 'Shot', 'Take', 'Comment', 'Log Note', 'Tape Name', 'Client']}
        onChange={setField}
      />
      <TextField
        size="small"
        label="Value"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button
        variant="outlined"
        onClick={() => void perform('clip.editMetadata', { items, fields: { [field]: value } })}
      >
        Set on all
      </Button>
    </Group>
  );
}

export function Notes() {
  const notes = useQuery<{ text: string }>('project.notes');
  const [draft, setDraft] = useState<string>();
  const stored = notes?.text ?? '';
  return (
    <Group title="Project notes">
      <TextField
        fullWidth
        multiline
        minRows={4}
        size="small"
        label="Notes"
        disabled={!notes}
        value={draft ?? stored}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={async () => {
          if (draft !== undefined && draft !== stored)
            await perform('project.setNotes', { text: draft });
          setDraft(undefined);
        }}
      />
    </Group>
  );
}

export function MetadataPanel() {
  const { sequence, project } = useEngine();
  const [chosen, setChosen] = useState('');
  const files = filesOf((project?.root.children ?? []) as BinItem[]);
  const segments = [...(sequence?.video ?? []), ...(sequence?.audio ?? [])].flatMap((t) => t.items);
  const selected = segments.filter((s) => sequence?.selection.includes(s.clip));
  const items = [...new Set(selected.map((s) => s.item))];
  const file = files.find((f) => String(f.item) === chosen);
  const clip = selected[0];
  const target = file ? { item: file.item! } : clip ? { clip: clip.clip } : undefined;
  return (
    <Stack component="section" aria-label="Info" sx={{ height: 1, minHeight: 0 }}>
      <PanelBar icon="material-symbols:info-outline-rounded" title="Info" />
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', pb: 2 }}>
        <Box sx={{ px: 2, pb: 2, pt: 0.5 }}>
          <Pick
            label="Show details of"
            value={file ? chosen : ''}
            choices={[
              ['', clip ? `Selected clip: ${clean(clip.name)}` : 'Selected clip'],
              ...files.map((f): [string, string] => [String(f.item), f.name]),
            ]}
            onChange={setChosen}
          />
        </Box>
        {!target && (
          <Typography variant="caption" color="text.secondary" sx={{ px: 2 }}>
            Select a clip on the timeline, or choose a file above
          </Typography>
        )}
        {target && <Fields key={JSON.stringify(target)} target={target} />}
        {!file && items.length > 1 && <Several items={items} />}
        <Notes />
      </Box>
    </Stack>
  );
}
