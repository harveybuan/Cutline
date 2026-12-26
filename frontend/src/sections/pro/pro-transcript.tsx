// Speech to text, editing by words, and narration.
import type { Word, Heard, Chosen, Paragraph } from './pro-transcript-model';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';

import { span } from './pro-transcript-model';
import { Setup } from './pro-transcript-setup';
import { Words } from './pro-transcript-words';
import { Search } from './pro-transcript-search';
import { Narration } from './pro-transcript-voice';
import { Tidy } from './pro-transcript-tidy';
import { Group, perform, useQuery } from './pro-fields';

export function Transcript() {
  const [again, setAgain] = useState(0);
  const script = useQuery<{
    words: Word[];
    paragraphs: Paragraph[];
    items: Heard[];
    current: number | null;
  }>('transcript.inspect', {}, again);
  const [chosen, setChosen] = useState<Chosen>();
  const [hits, setHits] = useState<{ from: number; to: number }[]>([]);
  const words = script?.words ?? [];
  // The words can have been cut since they were chosen.
  const held = chosen && chosen.every((i) => i < words.length) ? chosen : undefined;
  const range = held && span(held);
  const act = async (command: string, cut = false) => {
    await perform(command, range);
    if (cut) setChosen(undefined);
  };
  return (
    <Stack spacing={1} sx={{ pt: 1.5 }}>
      <Setup finished={() => setAgain((n) => n + 1)} />
      <Search found={setHits} />
      {words.length > 0 && (
        <>
          <Group title="Words">
            <Words
              words={words}
              paragraphs={script!.paragraphs}
              current={script!.current}
              chosen={held}
              choose={setChosen}
              hits={hits}
            />
            <Stack direction="row" flexWrap="wrap" gap={1}>
              <Button
                size="small"
                disabled={!range}
                onClick={() => void act('transcript.extract', true)}
              >
                Cut and close the gap
              </Button>
              <Button
                size="small"
                disabled={!range}
                onClick={() => void act('transcript.lift', true)}
              >
                Cut and leave a gap
              </Button>
              <Button size="small" disabled={!range} onClick={() => void act('transcript.select')}>
                Mark in and out around them
              </Button>
            </Stack>
          </Group>
          <Tidy />
        </>
      )}
      <Narration />
    </Stack>
  );
}
