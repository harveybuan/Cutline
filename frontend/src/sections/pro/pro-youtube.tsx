// YouTube videos in a full edit. Until one has the user's own file its picture is only a cover.
import type { Video } from './pro-lineup';
import type { Sequence } from './engine-types';

import { useRef, useState, useEffect } from 'react';

import { Box, Stack, Button, TextField, Typography } from '@mui/material';

import { useFloating } from './pro-float';
import { LiveVideo } from './pro-live';
import { ticks } from './engine-types';
import { Sheet } from '../studio/studio-controls';
import { desktop, errorText } from '../studio/studio-api';
import { timecode } from '../studio/project';
import { ask, notify, refresh, pickFiles, useEngine, usePlayhead } from './engine';

export type { Video };
const FILES = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'mp3', 'wav', 'm4a', 'aac', 'flac'];
/** A file this much longer or shorter than the video probably starts at another moment. */
const TOLERANCE = 1.5;

export function useVideos() {
  const { state } = useEngine();
  const [videos, set] = useState<Video[]>([]);
  useEffect(() => {
    let open = true;
    ask<Video[]>('youtube')
      .then((list) => open && set(list))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [state?.revision]);
  return videos;
}
export async function addVideo(
  video: { Id: string; Title: string; Duration: number },
  from: number,
  to: number
) {
  try {
    await ask('youtube.add', {
      video: video.Id,
      title: video.Title,
      duration: video.Duration,
      from,
      to,
    });
    await refresh();
    notify('Clip added to the timeline');
    return true;
  } catch (e) {
    notify(errorText(e), true);
    return false;
  }
}
async function link(item: number, path: string, shift: number) {
  try {
    await ask('youtube.original', { item, path, shift });
    await refresh();
    notify('File linked');
    return true;
  } catch (e) {
    notify(errorText(e), true);
    return false;
  }
}

/** The topmost clip at a time that is a YouTube video without a file. */
export function waiting(sequence: Sequence | undefined, videos: Video[], time: number) {
  const at = ticks(time);
  for (const track of [...(sequence?.video ?? [])].reverse()) {
    if (!track.enabled) continue;
    const clip = track.items.find((c) => c.enabled && c.start <= at && at < c.end);
    if (clip) return videos.find((v) => v.item === clip.item && !v.linked);
  }
  return undefined;
}

/** Shown over the monitor while the playhead is on a video that has no file yet. */
export function VideoCover() {
  const { sequence } = useEngine();
  const time = usePlayhead();
  const videos = useVideos();
  const [asking, choose] = useState<Video>();
  const video = waiting(sequence, videos, time);
  const frame = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  // The live video lies behind the main window only.
  const floating = useFloating();
  const some = !floating && desktop() && videos.some((v) => !v.linked);
  return (
    <>
      <Box ref={frame} sx={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
      {some && sequence && (
        <LiveVideo sequence={sequence} videos={videos} frame={frame} live={live} onLive={setLive} />
      )}
      {video && !live && (
        <Stack
          alignItems="center"
          justifyContent="flex-end"
          spacing={1}
          sx={{
            position: 'absolute',
            inset: 0,
            p: 2,
            backgroundColor: '#000',
            backgroundImage: 'url(https://i.ytimg.com/vi/' + video.video + '/hqdefault.jpg)',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        >
          <Stack
            direction="row"
            alignItems="center"
            spacing={1.5}
            sx={{ px: 1.5, py: 1, borderRadius: 1, bgcolor: 'rgba(17,20,25,0.88)' }}
          >
            <Typography variant="caption">
              Effects, sound and export need your own file of this video.
            </Typography>
            <Button size="small" variant="contained" onClick={() => choose(video)}>
              Choose file
            </Button>
          </Stack>
        </Stack>
      )}
      {asking && <LinkOriginal video={asking} close={() => choose(undefined)} />}
    </>
  );
}

/** The user's own file replaces the video. When the lengths differ they say by how much. */
export function LinkOriginal({ video, close }: { video: Video; close: () => void }) {
  const { project } = useEngine();
  const [path, setPath] = useState('');
  const [shift, setShift] = useState('0');
  const [length, setLength] = useState<number>();
  const expected = lengthOf(project?.root.children ?? [], video.item);
  const differs = length !== undefined && Math.abs(length - expected) > TOLERANCE;
  const amount = Number(shift);
  const ready = !!path && length !== undefined && !!shift.trim() && Number.isFinite(amount);
  return (
    <Sheet title="Use your own file" close={close}>
      <Typography variant="body2" color="text.secondary">
        Cutline never downloads from YouTube. Choose your file of “{video.name}”. Your clips keep
        their moments and effects.
      </Typography>
      <Button
        variant="outlined"
        color="inherit"
        onClick={async () => {
          const [chosen] = await pickFiles(FILES);
          if (!chosen) return;
          setLength(undefined);
          setPath(chosen);
          setLength(await measure(chosen).catch(() => undefined));
        }}
      >
        {path ? path.split('/').pop() : 'Choose file'}
      </Button>
      {differs && (
        <>
          <Typography variant="body2" color="text.secondary">
            Your file is {timecode(length)} long and the video {timecode(expected)}. Enter how many
            seconds later your file reaches the same moment. Use a minus sign if it gets there
            earlier.
          </Typography>
          <TextField
            label="Seconds later in your file"
            value={shift}
            onChange={(e) => setShift(e.target.value)}
          />
        </>
      )}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
        <Button color="inherit" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={!ready}
          onClick={async () => {
            if (await link(video.item, path, differs ? amount : 0)) close();
          }}
        >
          Use this file
        </Button>
      </Box>
    </Sheet>
  );
}
type Item = { item: number; duration: number; children?: Item[] };
function lengthOf(items: Item[], id: number): number {
  for (const item of items) {
    if (item.item === id) return item.duration / ticks(1);
    const inside = item.children && lengthOf(item.children, id);
    if (inside) return inside;
  }
  return 0;
}
const measure = (path: string) => ask<number>('length', { path });
