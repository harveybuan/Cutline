// Searching what was said, in this sequence or in every transcribed file of the project.
import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { seconds } from './engine-types';
import { Group, perform } from './pro-fields';
import { errorText } from '../studio/studio-api';
import { query, plain, notify } from './engine';
import { formatTime } from '../editor/editor-timeline';
import { Box, Choose } from './pro-graphics-controls';

type Match = {
  item: number;
  name: string;
  from: number;
  to: number;
  start: number;
  context: string;
};
type Reply = {
  matches: Match[];
  incomplete?: boolean;
  transcribedSources?: number;
  untranscribedSources?: number;
};

/** Shows the file in the Source monitor at the words found. */
async function open({ item, from, to }: Match) {
  try {
    const at = await query<{ start: number }>('transcript.openSearchResult', { item, from, to });
    await perform('source.open', { item });
    await perform('source.setPlayhead', { time: at.start });
  } catch (e) {
    notify(plain(errorText(e)), true);
  }
}

export function Search({ found }: { found: (hits: { from: number; to: number }[]) => void }) {
  const [words, setWords] = useState('');
  const [scope, setScope] = useState('sequence');
  const [reply, setReply] = useState<Reply>();
  const find = async () => {
    try {
      const next = await query<Reply>('transcript.search', { query: words, scope });
      setReply(next);
      found(scope === 'sequence' ? next.matches : []);
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  return (
    <Group title="Search what was said">
      <Choose
        label="Where to search"
        value={scope}
        choices={[
          ['sequence', 'This sequence'],
          ['project', 'All files'],
        ]}
        onChange={(next) => {
          setScope(next);
          setReply(undefined);
          found([]);
        }}
      />
      <Stack
        component="form"
        direction="row"
        spacing={1}
        onSubmit={(event) => {
          event.preventDefault();
          void find();
        }}
      >
        <Box label="Search words" value={words} onChange={setWords} />
        <Button type="submit" disabled={!words.trim()}>
          Find
        </Button>
      </Stack>
      {reply && (
        <Typography variant="caption" role="status">
          {reply.matches.length ? `${reply.matches.length} found` : 'No matches'}
          {reply.incomplete && ', and more. Search for more words to narrow it.'}
          {scope === 'project' &&
            Boolean(reply.untranscribedSources) &&
            `. ${reply.untranscribedSources} files have no transcript yet.`}
        </Typography>
      )}
      {scope === 'project' &&
        reply?.matches.map((m) => (
          <ButtonBase
            key={`${m.item}:${m.from}`}
            onClick={() => void open(m)}
            sx={{ display: 'block', textAlign: 'left', borderRadius: 1, px: 1, py: 0.5 }}
          >
            <Typography
              translate="no"
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block' }}
            >
              {m.name}, {formatTime(seconds(m.start))}
            </Typography>
            <Typography variant="body2">{m.context}</Typography>
          </ButtonBase>
        ))}
    </Group>
  );
}
