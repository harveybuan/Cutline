// Following an object through its clip, and what goes along with it then.
import type { Mask } from './pro-mask-panel';
import type { Followed } from './pro-follow-model';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';
import Checkbox from '@mui/material/Checkbox';
import Typography from '@mui/material/Typography';
import LinearProgress from '@mui/material/LinearProgress';

import { Icon } from 'src/ui/icon';

import { PauseJob } from './pro-job-pause';
import { ticks } from './engine-types';
import { Tool } from '../editor/editor-controls';
import { errorText } from '../studio/studio-api';
import { companions } from './pro-follow-model';
import { ask, run, plain, change, notify, jobBegan, useEngine, usePlayhead } from './engine';

type Direction = 'forward' | 'backward' | 'both';
type At = { clip: number; effect: number; mask: number };

/** Starts the job. What came of it is told by the engine when it is over. */
export async function follow(
  { clip, effect, mask }: At,
  seconds: number,
  direction: Direction,
  /** The clip itself moves, as close as this, so the object stays in the middle. */
  zoom?: number
) {
  try {
    await ask('object.follow', { clip, effect, mask, seconds, direction, zoom });
    jobBegan();
    notify('Following the object. You can go on editing. The Masks panel shows how far it is.');
  } catch (e) {
    notify(plain(errorText(e)), true);
  }
}

/** A running job with its progress, which can be stopped. */
export function JobRow({
  job,
}: {
  job: { id: number; label: string; progress?: number | null; status?: string };
}) {
  return (
    <Box sx={{ px: 2, py: 1 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="caption" noWrap sx={{ flex: 1 }}>
          {job.label}
        </Typography>
        <PauseJob job={job} />
        <Button
          size="small"
          color="inherit"
          onClick={() => void run('jobs.cancel', { job: job.id })}
          sx={{ py: 0, minWidth: 0, fontSize: 12 }}
        >
          Stop
        </Button>
      </Stack>
      <LinearProgress
        variant="determinate"
        aria-label={job.label}
        value={(job.progress ?? 0) * 100}
      />
    </Box>
  );
}

/** Another clip that goes along: which one, and whether its size does too. */
function Attach({ at }: { at: At }) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [size, setSize] = useState(false);
  const { sequence } = useEngine();
  const time = usePlayhead();
  const others = companions(sequence, at.clip, ticks(time));
  return (
    <>
      <Button
        size="small"
        color="inherit"
        aria-haspopup="menu"
        startIcon={<Icon icon="material-symbols:link-rounded" width={16} />}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ fontSize: 12 }}
      >
        Attach a title…
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(undefined)}>
        {!others.length && (
          <MenuItem dense disabled sx={{ whiteSpace: 'normal', maxWidth: 260 }}>
            Place a title over the clip at the playhead first.
          </MenuItem>
        )}
        {others.map((other) => (
          <MenuItem
            dense
            key={other.clip}
            onClick={() => {
              setAnchor(undefined);
              void change('object.attach', { ...at, seconds: time, to: other.clip, size });
            }}
          >
            <span>{other.name}</span>
            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              {other.track}
            </Typography>
          </MenuItem>
        ))}
        {!!others.length && <Divider />}
        {!!others.length && (
          <MenuItem
            dense
            role="menuitemcheckbox"
            aria-checked={size}
            onClick={() => setSize(!size)}
          >
            <Checkbox size="small" tabIndex={-1} checked={size} sx={{ p: 0, mr: 1 }} />
            <span>Grow and shrink with it</span>
          </MenuItem>
        )}
      </Menu>
    </>
  );
}

/** How close to go in. At 1 the clip just fills the picture, and hardly has room to move. */
const ZOOMS = [1.1, 1.4, 2, 3];
function Center({ at }: { at: At }) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  return (
    <>
      <Button
        size="small"
        color="inherit"
        aria-haspopup="menu"
        startIcon={<Icon icon="material-symbols:center-focus-strong-outline-rounded" width={16} />}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ fontSize: 12 }}
      >
        Keep in the middle
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(undefined)}>
        {ZOOMS.map((zoom) => (
          <MenuItem
            dense
            key={zoom}
            onClick={() => {
              setAnchor(undefined);
              void change('object.center', { ...at, zoom });
            }}
          >
            {Math.round(zoom * 100)} %
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/** What can be done with an object as a whole, above the settings of its masks. */
export function FollowCard({
  clip,
  owner,
  object,
  busy,
}: {
  clip: number;
  /** The name of the effect it is on. */
  owner: string;
  object: Followed<Mask>;
  busy: boolean;
}) {
  const time = usePlayhead();
  const at = { clip, effect: object.effect, mask: object.masks[0].mask };
  const moves = object.masks.some((mask) => (mask.pathKeyframes?.length ?? 0) > 1);
  const ways = [
    ['backward', 'Follow it backward', 'material-symbols:skip-previous-rounded'],
    ['both', 'Follow it both ways', 'material-symbols:swap-horiz-rounded'],
    ['forward', 'Follow it forward', 'material-symbols:skip-next-rounded'],
  ] as const;
  return (
    <Box
      role="group"
      aria-label={`${object.name} on ${owner}`}
      sx={{ px: 2, py: 1, borderTop: 1, borderColor: 'divider' }}
    >
      <Stack direction="row" alignItems="center">
        <Typography variant="subtitle2" noWrap sx={{ flex: 1, fontSize: 12.5 }}>
          Follow the object
        </Typography>
        {ways.map(([direction, label, icon]) => (
          <Tool
            key={direction}
            label={label}
            icon={icon}
            disabled={busy}
            onClick={() => void follow(at, time, direction)}
          />
        ))}
      </Stack>
      {moves ? (
        <Stack direction="row" flexWrap="wrap" sx={{ mx: -0.5 }}>
          <Attach at={at} />
          <Center at={at} />
        </Stack>
      ) : (
        <Typography variant="caption" color="text.secondary">
          The mask takes its shape in every frame, from the playhead on.
        </Typography>
      )}
    </Box>
  );
}
