// The words of the sequence: choosing by pointer or keyboard, correcting and naming speakers.
import type { ClipDetail } from './engine-types';
import type { Spot, Word, Chosen, Paragraph, Transcript } from './pro-transcript-model';

import { useRef, useState } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { seconds } from './engine-types';
import { perform } from './pro-fields';
import { errorText } from '../studio/studio-api';
import { Box as Field } from './pro-graphics-controls';
import { formatTime } from '../editor/editor-timeline';
import { ask, seek, plain, notify } from './engine';
import { span, moveBy, corrected } from './pro-transcript-model';

/** A name that becomes a box to type in when it is clicked. */
function Speaker({ name }: { name: string }) {
  const [draft, setDraft] = useState<string>();
  const save = () => {
    const next = draft?.trim();
    setDraft(undefined);
    if (next && next !== name)
      void perform('transcript.renameSpeaker', { speaker: name, name: next });
  };
  if (draft === undefined)
    return (
      <Button
        translate="no"
        size="small"
        aria-label={`Rename ${name}`}
        onClick={() => setDraft(name)}
      >
        {name}
      </Button>
    );
  return (
    <Box
      component="input"
      autoFocus
      aria-label={`New name for ${name}`}
      value={draft}
      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e: React.KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') setDraft(undefined);
      }}
    />
  );
}

export function Words({
  words,
  paragraphs,
  current,
  chosen,
  choose,
  hits,
}: {
  words: Word[];
  paragraphs: Paragraph[];
  current: number | null;
  chosen?: Chosen;
  choose: (next?: Chosen) => void;
  hits: { from: number; to: number }[];
}) {
  const list = useRef<HTMLDivElement>(null);
  const [fix, setFix] = useState('');
  const range = chosen && span(chosen);
  const one = range && range.from === range.to ? words[range.from] : undefined;
  const element = (i: number) => list.current?.querySelector<HTMLElement>(`[data-word="${i}"]`);
  const go = (next: Chosen) => {
    choose(next);
    const word = words[next[1]];
    if (word) void seek(seconds(word.start));
    element(next[1])?.focus();
  };
  const keys = (event: React.KeyboardEvent) => {
    const at = Number((event.target as HTMLElement).dataset.word);
    if (!Number.isInteger(at)) return;
    let next: Chosen | undefined;
    if (event.key === 'a' && event.metaKey) next = [0, words.length - 1];
    else if (event.key === 'Escape') {
      choose(undefined);
      event.preventDefault();
      event.stopPropagation();
      return;
    } else {
      const spots: Spot[] = words.map((_, i) => {
        const el = element(i);
        return { top: el?.offsetTop ?? 0, left: el?.offsetLeft ?? 0 };
      });
      next = moveBy(event, chosen && chosen[1] === at ? chosen : [at, at], spots, paragraphs);
    }
    if (!next) return;
    // These keys move the playhead elsewhere in the editor.
    event.preventDefault();
    event.stopPropagation();
    go(next);
  };
  const correct = async () => {
    const word = words[range!.from];
    try {
      const [{ clip }, whole] = await Promise.all([
        ask<ClipDetail>('clip', { clip: word.clip }),
        ask<Transcript>('transcript', { item: word.item }),
      ]);
      const placed = { start: clip.start, sourceIn: clip.source_in, speed: clip.speed };
      const transcript = corrected(whole, word, placed, fix);
      if (!transcript) return notify('This word was not found in its file any more.', true);
      if ((await perform('transcript.set', { item: word.item, transcript })) !== undefined)
        setFix('');
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  const first = chosen?.[1] ?? 0;
  return (
    <Stack spacing={1}>
      <Typography variant="caption" color="text.secondary">
        Click a word to go there and Shift-click another to choose those between. Arrows move by
        word and line, Home and End to the ends of a line, Option with up or down by passage. Hold
        Shift to choose as you move.
      </Typography>
      <Box
        ref={list}
        role="group"
        aria-label="Transcript words"
        onKeyDown={keys}
        sx={{ position: 'relative', maxHeight: 320, overflow: 'auto', lineHeight: 2 }}
      >
        {paragraphs.map((p) => (
          <div key={p.from}>
            <Stack direction="row" alignItems="center" spacing={1}>
              {p.speaker && <Speaker name={p.speaker} />}
              <Typography variant="caption" color="text.secondary">
                {formatTime(seconds(p.start))}
              </Typography>
            </Stack>
            {words.slice(p.from, p.to + 1).map((word) => {
              const picked = range && word.i >= range.from && word.i <= range.to;
              const hit = hits.some((f) => word.i >= f.from && word.i <= f.to);
              return (
                <ButtonBase
                  translate="no"
                  key={word.i}
                  data-word={word.i}
                  // One stop for Tab; the arrows move inside.
                  tabIndex={word.i === Math.min(first, words.length - 1) ? 0 : -1}
                  aria-pressed={Boolean(picked)}
                  onClick={(event) =>
                    go(event.shiftKey && chosen ? [chosen[0], word.i] : [word.i, word.i])
                  }
                  sx={{
                    px: 0.35,
                    mr: 0.25,
                    fontSize: 13,
                    borderRadius: 0.5,
                    verticalAlign: 'baseline',
                    bgcolor: picked ? 'action.selected' : 'transparent',
                    color: hit ? 'primary.main' : 'text.primary',
                    textDecoration: word.i === current ? 'underline' : 'none',
                    '&.Mui-focusVisible': { outline: 2, outlineStyle: 'solid' },
                  }}
                >
                  {word.text}
                </ButtonBase>
              );
            })}
          </div>
        ))}
      </Box>
      {one && (
        <Stack
          component="form"
          direction="row"
          spacing={1}
          onSubmit={(event) => {
            event.preventDefault();
            void correct();
          }}
        >
          <Field label={`Correct “${one.text}” to`} value={fix} onChange={setFix} />
          <Button type="submit" disabled={!fix.trim()}>
            Correct
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
