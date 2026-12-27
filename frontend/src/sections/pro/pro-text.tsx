// Captions and the transcript.
import type { CaptionTrack } from './pro-text-model';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Stack from '@mui/material/Stack';

import { useQuery, innerTabs } from './pro-fields';
import { StylePanel } from './pro-text-style';
import { Transcript } from './pro-transcript';
import { CaptionList } from './pro-text-captions';
import { NewTrack, TrackSettings, ExportCaptions } from './pro-text-track';

function Captions() {
  const data = useQuery<{ tracks: CaptionTrack[]; selection: number[] }>('captions.list');
  const [chosen, setChosen] = useState<number>();
  const tracks = data?.tracks ?? [];
  const track = tracks.find((t) => t.id === chosen) ?? tracks[0];
  return (
    <Stack spacing={1.5} sx={{ pt: 1 }}>
      {track && (
        <>
          <TrackSettings tracks={tracks} track={track} choose={setChosen} />
          <CaptionList track={track} selection={data!.selection} />
          <ExportCaptions track={track} />
          <StylePanel key={track.id} track={track} />
        </>
      )}
      <NewTrack />
    </Stack>
  );
}

export function TextPanel() {
  const [tab, setTab] = useState(0);
  return (
    <Stack component="section" aria-label="Text" sx={{ height: 1, minHeight: 0 }}>
      <Tabs value={tab} onChange={(_, next) => setTab(next)} aria-label="Text tools" sx={innerTabs}>
        <Tab label="Captions" />
        <Tab label="Transcript" />
      </Tabs>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', pt: 1.5, pb: 2 }}>
        {tab === 0 ? <Captions /> : <Transcript />}
      </Box>
    </Stack>
  );
}
