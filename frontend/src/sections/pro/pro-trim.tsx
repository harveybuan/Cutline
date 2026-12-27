// Trimming at the selected edit point: the frames on both sides of the cut, trim buttons and play
// around. Draws nothing while no edit point is selected.
import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { seconds } from './engine-types';
import { Tool } from '../editor/editor-controls';
import { timecode } from './pro-timeline-math';
import { run, play, pause, query, pictureOf, useEngine } from './engine';

type Side = { item: number; name: string; time: number; mediaTime: number; track: string } | null;
type Monitor =
  | { active: false }
  | { active: true; kind: string; editTime: number; outgoing: Side; incoming: Side };

/** Seconds played before and after the cut. */
const AROUND = 2;
const WIDTH = 320;

function Frame({
  title,
  side,
  rate,
}: {
  title: string;
  side: Side;
  rate: { num: number; den: number };
}) {
  const [url, setUrl] = useState<string>();
  const item = side?.item;
  const at = side?.mediaTime;
  useEffect(() => {
    let open = true;
    if (item === undefined || at === undefined) setUrl(undefined);
    else
      pictureOf(item, seconds(at), WIDTH)
        .then((picture) => open && setUrl(picture.url))
        .catch(() => open && setUrl(undefined));
    return () => {
      open = false;
    };
  }, [item, at]);
  return (
    <Box component="figure" sx={{ m: 0, flex: 1, minWidth: 0 }}>
      <Box sx={{ aspectRatio: '16 / 9', bgcolor: 'common.black', display: 'grid' }}>
        {url && (
          <Box
            component="img"
            src={url}
            alt={`${title}: ${side?.name}`}
            sx={{ width: 1, height: 1, objectFit: 'contain' }}
          />
        )}
      </Box>
      <Typography component="figcaption" variant="caption" noWrap sx={{ display: 'block' }}>
        {title}
        {side ? ` ${side.track} ${timecode(side.time, rate)} ${side.name}` : ': no clip'}
      </Typography>
    </Box>
  );
}

export function TrimMonitor() {
  const { sequence, playing } = useEngine();
  const [monitor, setMonitor] = useState<Monitor>();
  useEffect(() => {
    let open = true;
    query<Monitor>('trim.monitor')
      .then((reply) => open && setMonitor(reply))
      .catch(() => open && setMonitor(undefined));
    return () => {
      open = false;
    };
  }, [sequence]);
  if (!sequence || !monitor?.active) return null;
  const rate = sequence.settings.frame_rate;
  const cut = seconds(monitor.editTime);
  const around = () =>
    playing
      ? void pause()
      : void play({ from: Math.max(0, cut - AROUND), to: cut + AROUND, loop: true });
  const button = (label: string, icon: Parameters<typeof Tool>[0]['icon'], command: string) => (
    <Tool label={label} icon={icon} onClick={() => void run(command)} />
  );
  return (
    <Stack component="section" aria-label="Trim monitor" spacing={1} sx={{ p: 2 }}>
      <Stack direction="row" spacing={1}>
        <Frame title="Outgoing" side={monitor.outgoing} rate={rate} />
        <Frame title="Incoming" side={monitor.incoming} rate={rate} />
      </Stack>
      <Stack direction="row" alignItems="center" justifyContent="center">
        {button(
          'Trim backward many',
          'material-symbols:keyboard-double-arrow-left-rounded',
          'trim.backwardMany'
        )}
        {button('Trim backward', 'material-symbols:chevron-left-rounded', 'trim.backward')}
        <Tool
          label={playing ? 'Stop playing around the cut' : 'Play around the cut'}
          icon="material-symbols:repeat-rounded"
          active={playing}
          onClick={around}
        />
        {button('Trim forward', 'material-symbols:chevron-right-rounded', 'trim.forward')}
        {button(
          'Trim forward many',
          'material-symbols:keyboard-double-arrow-right-rounded',
          'trim.forwardMany'
        )}
        {button(
          'Extend to playhead',
          'material-symbols:align-horizontal-center-rounded',
          'trim.extendToPlayhead'
        )}
        {button(
          `Change trim type, now ${monitor.kind}`,
          'material-symbols:swap-horiz-rounded',
          'trim.toggleType'
        )}
        {button('Deselect edit point', 'material-symbols:close-rounded', 'trim.clear')}
      </Stack>
    </Stack>
  );
}
