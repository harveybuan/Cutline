// Caption tracks: making, choosing, naming, hiding, locking, bringing in and writing out.
import type { CaptionTrack } from './pro-text-model';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';

import { Tool } from '../editor/editor-controls';
import { Box, Check } from './pro-graphics-controls';
import { errorText } from '../studio/studio-api';
import { Pick, Entry, Group, perform } from './pro-fields';
import { plain, notify, pickSave, pickFiles } from './engine';

const EXPORTS = ['srt', 'vtt', 'scc', 'mcc', 'stl', 'ttml', 'dfxp'];
const KINDS: [string, string][] = [
  ['Subtitle', 'Subtitles'],
  ['CEA-608', 'Closed captions (CEA-608)'],
  ['CEA-708', 'Closed captions (CEA-708)'],
  ['Teletext', 'Teletext'],
];

export function NewTrack() {
  const [format, setFormat] = useState('Subtitle');
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('');
  const importFile = async () => {
    try {
      const [path] = await pickFiles([...EXPORTS, 'xml']);
      if (path) void perform('captions.import', { path });
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  return (
    <Group title="New track">
      <Pick label="Kind of track" value={format} choices={KINDS} onChange={setFormat} />
      <Box label="Track name, if you like" value={name} onChange={setName} />
      <Box label="Language code, such as en or fr" value={language} onChange={setLanguage} />
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button
          size="small"
          variant="outlined"
          onClick={() =>
            void perform('captions.newTrack', {
              format,
              ...(name.trim() && { name: name.trim() }),
              ...(language.trim() && { language: language.trim() }),
            })
          }
        >
          New track
        </Button>
        <Button size="small" variant="outlined" onClick={() => void importFile()}>
          Import a caption file
        </Button>
      </Stack>
    </Group>
  );
}

export function TrackSettings({
  tracks,
  track,
  choose,
}: {
  tracks: CaptionTrack[];
  track: CaptionTrack;
  choose: (id: number) => void;
}) {
  const set = (change: Record<string, unknown>) =>
    void perform('captions.setTrack', { track: track.id, ...change });
  return (
    <Stack spacing={1} sx={{ px: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Pick
          label="Track"
          value={String(track.id)}
          choices={tracks.map((t) => [String(t.id), `${t.label} ${t.name}`])}
          onChange={(id) => choose(+id)}
        />
        <Tool
          label="Delete track"
          icon="material-symbols:delete-outline-rounded"
          onClick={() => void perform('captions.deleteTrack', { track: track.id })}
        />
      </Stack>
      <Stack direction="row" spacing={1}>
        <Entry
          key={`${track.id}:name`}
          label="Track name"
          value={track.name}
          onCommit={(name) => name.trim() && set({ name })}
        />
        <Entry
          key={`${track.id}:language`}
          label="Language code"
          value={track.language}
          onCommit={(language) => set({ language })}
        />
      </Stack>
      <Stack direction="row" flexWrap="wrap">
        <Check label="Shown" checked={track.enabled} onChange={(enabled) => set({ enabled })} />
        <Check label="Locked" checked={track.locked} onChange={(locked) => set({ locked })} />
      </Stack>
    </Stack>
  );
}

export function ExportCaptions({ track }: { track: CaptionTrack }) {
  const [format, setFormat] = useState('srt');
  const exportFile = async () => {
    try {
      const path = await pickSave(`Captions.${format}`, [format]);
      if (path) void perform('captions.export', { path, format, track: track.id });
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  return (
    <Stack direction="row" spacing={1} sx={{ px: 2 }}>
      <Pick
        label="File format"
        value={format}
        choices={EXPORTS.map((f) => [f, f.toUpperCase()])}
        onChange={setFormat}
      />
      <Button
        variant="outlined"
        disabled={!track.captions.length}
        onClick={() => void exportFile()}
        sx={{ flexShrink: 0 }}
      >
        Export file
      </Button>
    </Stack>
  );
}
