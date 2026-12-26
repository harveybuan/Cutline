// The captions of a track: choosing, timing, typing, adding, joining and finding.
import type { Caption, CaptionTrack } from './pro-text-model';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';

import { Find } from './pro-text-find';
import { seconds, ticks } from './engine-types';
import { formatTime } from '../editor/editor-timeline';
import { Tool, Value } from '../editor/editor-controls';
import { readPlayhead } from './engine';
import { Entry, perform } from './pro-fields';
import { Check } from './pro-graphics-controls';
import { gapAfter, selectInput } from './pro-text-model';

function Row({
  caption,
  index,
  track,
  selected,
  select,
  speakers,
}: {
  caption: Caption;
  index: number;
  track: CaptionTrack;
  selected: boolean;
  select: (keys: { shift?: boolean; meta?: boolean }) => void;
  speakers: boolean;
}) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const next = gapAfter(track.captions, caption.id, ticks(3), ticks(0.1));
  return (
    <Stack
      component="li"
      ref={row}
      spacing={0.5}
      sx={{ py: 1, px: 1, borderRadius: 1, bgcolor: selected ? 'action.selected' : 'transparent' }}
    >
      <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap">
        <Checkbox
          size="small"
          checked={selected}
          slotProps={{ input: { 'aria-label': `Select caption ${index + 1}` } }}
          // A click on the box itself adds or removes, unless Shift asks for all between.
          onClick={(e) => select({ shift: e.shiftKey, meta: !e.shiftKey })}
        />
        <Value
          inline
          time
          label={`Start of caption ${index + 1}`}
          value={seconds(caption.start)}
          onCommit={(startSeconds) =>
            void perform('captions.setTimes', { caption: caption.id, startSeconds })
          }
        />
        <Value
          inline
          time
          label={`End of caption ${index + 1}`}
          value={seconds(caption.end)}
          onCommit={(endSeconds) =>
            void perform('captions.setTimes', { caption: caption.id, endSeconds })
          }
        />
        <Tool
          label={`Go to ${formatTime(seconds(caption.start))}`}
          icon="material-symbols:play-arrow-rounded"
          onClick={() => void perform('captions.goTo', { caption: caption.id })}
        />
        <Tool
          label={`Add a caption after caption ${index + 1}`}
          icon="material-symbols:add-rounded"
          disabled={!next}
          onClick={() =>
            next &&
            void perform('captions.add', {
              track: track.id,
              time: next.time,
              durationSeconds: seconds(next.length),
            })
          }
        />
      </Stack>
      <Box onClick={() => !selected && select({})}>
        <Entry
          multiline
          label={`Caption ${index + 1}`}
          value={caption.text}
          onCommit={(text) => void perform('captions.setText', { caption: caption.id, text })}
        />
      </Box>
      {speakers && (
        <Entry
          label={`Speaker of caption ${index + 1}`}
          value={caption.speaker ?? ''}
          onCommit={(speaker) =>
            void perform('captions.setText', {
              caption: caption.id,
              speaker: speaker.trim() || null,
            })
          }
        />
      )}
    </Stack>
  );
}

export function CaptionList({ track, selection }: { track: CaptionTrack; selection: number[] }) {
  const [anchor, setAnchor] = useState<number>();
  const [speakers, setSpeakers] = useState(false);
  const all = track.captions.map((c) => c.id);
  const ids = all.filter((id) => selection.includes(id));
  const select = (id: number) => (keys: { shift?: boolean; meta?: boolean }) => {
    if (!keys.shift) setAnchor(id);
    void perform('captions.select', selectInput(all, id, anchor, keys));
  };
  const remove = (ripple: boolean) => void perform('captions.delete', { captions: ids, ripple });
  return (
    <Stack spacing={1}>
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ px: 2 }}>
        <Button
          size="small"
          variant="outlined"
          onClick={() => void perform('captions.add', { track: track.id })}
        >
          Add at playhead
        </Button>
        <Button
          size="small"
          onClick={() => {
            const at = ticks(readPlayhead());
            const under = track.captions.find((c) => c.start < at && at < c.end);
            void perform('captions.split', { time: at, ...(under && { caption: under.id }) });
          }}
        >
          Split at playhead
        </Button>
        <Button
          size="small"
          disabled={ids.length < 2}
          onClick={() => void perform('captions.merge', { captions: ids })}
        >
          Merge
        </Button>
        <Button size="small" disabled={!ids.length} onClick={() => remove(false)}>
          Delete
        </Button>
        <Button size="small" disabled={!ids.length} onClick={() => remove(true)}>
          Delete and close the gap
        </Button>
        <Button size="small" onClick={() => void perform('captions.previous')}>
          Previous
        </Button>
        <Button size="small" onClick={() => void perform('captions.next')}>
          Next
        </Button>
        <Button
          size="small"
          disabled={!ids.length}
          onClick={() => void perform('graphics.upgradeCaption', { captions: ids })}
        >
          Make into titles
        </Button>
        <Button
          size="small"
          disabled={!all.length}
          onClick={() => void perform('captions.select', { captions: all })}
        >
          Select all
        </Button>
      </Stack>
      <Find
        key={track.id}
        captions={track.captions}
        show={(id) => {
          setAnchor(id);
          void perform('captions.goTo', { caption: id });
          void perform('captions.select', { captions: [id] });
        }}
      />
      <Box sx={{ px: 2 }}>
        <Check label="Show speakers" checked={speakers} onChange={setSpeakers} />
      </Box>
      {!track.captions.length && (
        <Box sx={{ px: 2, fontSize: 12 }}>No captions on this track yet.</Box>
      )}
      <Box component="ul" sx={{ m: 0, px: 1, listStyle: 'none' }}>
        {track.captions.map((caption, index) => (
          <Row
            key={caption.id}
            caption={caption}
            index={index}
            track={track}
            selected={ids.includes(caption.id)}
            select={select(caption.id)}
            speakers={speakers || Boolean(caption.speaker)}
          />
        ))}
      </Box>
    </Stack>
  );
}
