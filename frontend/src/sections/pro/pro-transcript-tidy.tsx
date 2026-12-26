// Removing pauses and filler words, making captions and writing the transcript to a file.
import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';

import { errorText } from '../studio/studio-api';
import { plain, notify, pickSave } from './engine';
import { Pick, Group, perform } from './pro-fields';
import { typed } from './pro-graphics-model';
import { Box, Check } from './pro-graphics-controls';

export function Tidy() {
  const [pause, setPause] = useState('0.8');
  const [letters, setLetters] = useState('');
  const [lines, setLines] = useState('2');
  const [format, setFormat] = useState('txt');
  const [times, setTimes] = useState(false);
  const [speakers, setSpeakers] = useState(true);
  const exportText = async () => {
    try {
      const path = await pickSave(`Transcript.${format}`, [format]);
      if (path) void perform('transcript.export', { path, format, timecodes: times, speakers });
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  const shortest = typed(pause);
  const most = typed(letters, 8, 200);
  return (
    <>
      <Group title="Tidy up">
        <Stack direction="row" spacing={1}>
          <Box number label="Pause length, seconds" value={pause} onChange={setPause} />
          <Button
            variant="outlined"
            disabled={!(shortest && shortest > 0)}
            onClick={() => void perform('transcript.removePauses', { minSeconds: shortest })}
            sx={{ flexShrink: 0 }}
          >
            Remove pauses
          </Button>
        </Stack>
        <Button variant="outlined" onClick={() => void perform('transcript.removeFillers')}>
          Remove filler words
        </Button>
      </Group>
      <Group title="Captions from the words">
        <Box number label="Most letters in a line" value={letters} onChange={setLetters} />
        <Pick
          label="Lines in a caption"
          value={lines}
          choices={[
            ['1', 'One'],
            ['2', 'Two'],
          ]}
          onChange={setLines}
        />
        <Button
          variant="outlined"
          onClick={() =>
            void perform('transcript.createCaptions', {
              lines: Number(lines),
              ...(most && { maxChars: Math.round(most) }),
            })
          }
        >
          Create captions
        </Button>
      </Group>
      <Group title="Write to a file">
        <Pick
          label="File format"
          value={format}
          choices={[
            ['txt', 'Plain text'],
            ['docx', 'Word document'],
            ['hwpx', 'Hangul document'],
          ]}
          onChange={setFormat}
        />
        <Stack direction="row" flexWrap="wrap">
          <Check label="With times" checked={times} onChange={setTimes} />
          <Check label="With speaker names" checked={speakers} onChange={setSpeakers} />
        </Stack>
        <Button variant="outlined" onClick={() => void exportText()}>
          Export transcript
        </Button>
      </Group>
    </>
  );
}
