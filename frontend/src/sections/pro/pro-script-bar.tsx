// The panel's second row: finding words and jumping to a scene or page; and the take's buttons.
import type { RefObject } from 'react';
import type { Line, Pass } from './pro-script-model';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { Pick } from './pro-fields';
import { labelled } from './pro-script-search';
import { Tool } from '../editor/editor-controls';

export function FindBar({
  lines,
  input,
  words,
  count,
  setWords,
  step,
  jump,
}: {
  lines: Line[];
  input: RefObject<HTMLInputElement | null>;
  words: string;
  /** Such as `2 of 5`. */
  count: string;
  setWords: (words: string) => void;
  step: (direction: 1 | -1) => void;
  jump: (line: number) => void;
}) {
  const scenes = labelled(lines, 'scene');
  const pages = labelled(lines, 'page');
  return (
    <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ px: 2, py: 0.5 }}>
      <TextField
        size="small"
        label="Search script"
        value={words}
        inputRef={input}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          step(e.shiftKey ? -1 : 1);
        }}
        sx={{ flex: 1, minWidth: 120 }}
      />
      <Tool
        label="Previous match"
        icon="material-symbols:arrow-upward-rounded"
        disabled={!words.trim()}
        onClick={() => step(-1)}
      />
      <Tool
        label="Next match"
        icon="material-symbols:arrow-downward-rounded"
        disabled={!words.trim()}
        onClick={() => step(1)}
      />
      <Typography variant="caption" role="status" sx={{ minWidth: 56 }}>
        {count}
      </Typography>
      {[['Scene', scenes] as const, ['Page', pages] as const].map(
        ([label, choices]) =>
          !!choices.length && (
            <Stack key={label} sx={{ width: 90 }}>
              <Pick label={label} value="" choices={choices} onChange={(v) => jump(Number(v))} />
            </Stack>
          )
      )}
    </Stack>
  );
}

/** Play and Record for the picked take, and what is done to the selected lines. */
export function TakeBar({
  disabled,
  pass,
  pen,
  choices,
  does,
}: {
  /** No take is picked. */
  disabled: boolean;
  pass?: Pass;
  /** The colour the colour button gives. */
  pen: string;
  choices: (string | [string, string])[];
  does: {
    play: () => void;
    record: () => void;
    mark: () => void;
    offscreen: () => void;
    colour: () => void;
    setPen: (pen: string) => void;
  };
}) {
  return (
    <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ px: 2 }}>
      <Button
        size="small"
        aria-pressed={pass?.recording === false}
        variant={pass?.recording === false ? 'contained' : 'outlined'}
        disabled={disabled}
        onClick={does.play}
      >
        Play take
      </Button>
      <Button
        size="small"
        color="error"
        aria-pressed={Boolean(pass?.recording)}
        variant={pass?.recording ? 'contained' : 'outlined'}
        disabled={disabled}
        onClick={does.record}
      >
        Record marks
      </Button>
      <Tool
        label="Mark the selected line"
        icon="material-symbols:diamond-outline-rounded"
        disabled={disabled}
        onClick={does.mark}
      />
      <Tool
        label="Mark or clear offscreen"
        icon="material-symbols:visibility-off-outline-rounded"
        disabled={disabled}
        onClick={does.offscreen}
      />
      <Tool
        label="Colour the selected lines"
        icon="material-symbols:colorize-rounded"
        disabled={disabled}
        onClick={does.colour}
      />
      <Box sx={{ width: 110 }}>
        <Pick
          label="Line colour"
          value={pen}
          choices={[['take', 'Same as the take'], ...choices]}
          onChange={does.setPen}
        />
      </Box>
    </Stack>
  );
}
