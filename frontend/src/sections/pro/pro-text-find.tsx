// Find and replace in the captions of a track.
import type { Caption } from './pro-text-model';

import { useState } from 'react';

import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';

import { group, notify } from './engine';
import { Box, Check } from './pro-graphics-controls';
import { step, matches, replaceSteps } from './pro-text-model';

export function Find({ captions, show }: { captions: Caption[]; show: (id: number) => void }) {
  const [search, setSearch] = useState('');
  const [next, setNext] = useState('');
  const [exact, setExact] = useState(false);
  const [at, setAt] = useState(-1);
  const found = matches(captions, search, exact);
  const current = found[at];
  const go = (direction: 1 | -1) => {
    const to = step(at, direction, found.length);
    setAt(to);
    if (to >= 0) show(found[to].id);
  };
  const replace = async (which: Caption[]) => {
    const steps = replaceSteps(which, search, next, exact);
    if (!steps.length) return notify('Nothing was replaced. A caption cannot be left empty.', true);
    if (await group('Replace in captions', steps)) notify(`Replaced in ${steps.length} captions`);
    return undefined;
  };
  return (
    <Stack spacing={1} sx={{ px: 2 }}>
      <Stack
        component="form"
        direction="row"
        spacing={1}
        alignItems="center"
        onSubmit={(event) => {
          event.preventDefault();
          go(1);
        }}
      >
        <Box
          label="Find in captions"
          value={search}
          onChange={(value) => {
            setSearch(value);
            setAt(-1);
          }}
        />
        <Button type="submit" disabled={!found.length}>
          Next match
        </Button>
        <Button disabled={!found.length} onClick={() => go(-1)}>
          Back
        </Button>
      </Stack>
      {search && (
        <>
          <span role="status" style={{ fontSize: 12 }}>
            {found.length
              ? `${current ? `${at + 1} of ` : ''}${found.length} captions match`
              : 'No matches'}
          </span>
          <Box label="Replace with" value={next} onChange={setNext} />
          <Stack direction="row" flexWrap="wrap" alignItems="center" gap={1}>
            <Check label="Match capitals" checked={exact} onChange={setExact} />
            <Button size="small" disabled={!current} onClick={() => void replace([current])}>
              Replace
            </Button>
            <Button size="small" disabled={!found.length} onClick={() => void replace(found)}>
              Replace all
            </Button>
          </Stack>
        </>
      )}
    </Stack>
  );
}
