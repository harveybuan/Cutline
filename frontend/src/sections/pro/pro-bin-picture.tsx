// The picture of a file in the project panel. Moving the pointer across it runs through the file.
import type { IconName } from 'src/ui/icon';
import type { BinItem } from './engine-types';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';

import { Icon } from 'src/ui/icon';

import { ticks, seconds } from './engine-types';
import { isOther, useCover, useStamp } from './pro-covers';
import { hoverTime } from './pro-bin-model';
import { run, remember, useEngine, pictureWithin } from './engine';

export type BinEntry = BinItem & { id?: number };
const pictures = remember<string>(300);
const ICONS: Partial<Record<string, IconName>> = {
  Sequence: 'material-symbols:view-timeline-outline-rounded',
  Graphic: 'material-symbols:title-rounded',
  Script: 'material-symbols:description-outline-rounded',
};

export function BinPicture({ entry, scrub }: { entry: BinEntry; scrub: boolean }) {
  const { state } = useEngine();
  const [url, set] = useState<string>();
  const [passing, setPassing] = useState<{ url?: string; share: number }>();
  const wanted = useRef<number>(undefined);
  const busy = useRef(false);
  const at = useRef<number>(undefined);
  const length = seconds(entry.duration || 0);
  const none = /Audio|Script|Bin/.test(entry.type) || Boolean(entry.children);
  const cover = useCover(entry.item);
  const stamp = useStamp(entry.item);
  const before = useRef(stamp);
  // A subclip can be given another part of its file.
  const what = stamp && entry.type === 'Subclip' ? `${stamp} at ${state?.revision}` : stamp;
  const latest = useRef(what);
  useEffect(() => {
    if (none || stamp === undefined) return undefined;
    if (isOther(before.current, stamp)) set(undefined);
    before.current = stamp;
    if (latest.current !== what) setPassing((old) => old && { share: old.share });
    latest.current = what;
    let open = true;
    const name = [state?.path, entry.item, entry.duration, what].join(':');
    const load = () =>
      pictures(name, () => pictureWithin(entry.item, length / 4).then((p) => p.url))
        .then((next) => open && set(next))
        .catch(() => open && set(undefined));
    // The picture of a sequence follows once the edit rests.
    const timer = setTimeout(() => void load(), entry.type === 'Sequence' ? 1200 : 0);
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [entry.item, entry.type, entry.duration, length, state?.path, none, stamp, what]);

  const pass = async (share: number) => {
    at.current = hoverTime(share, length);
    wanted.current = at.current;
    setPassing((old) => ({ ...old, share }));
    if (busy.current) return;
    // Only the newest place is drawn.
    busy.current = true;
    while (wanted.current !== undefined) {
      const time: number = wanted.current;
      wanted.current = undefined;
      const asked = latest.current;
      const next = await pictureWithin(entry.item, time).catch(() => undefined);
      // It shows something else by now.
      if (latest.current !== asked) continue;
      setPassing((old) => old && { ...old, url: next?.url ?? old.url });
    }
    busy.current = false;
  };
  const leave = () => {
    wanted.current = undefined;
    at.current = undefined;
    setPassing(undefined);
  };
  // I and O while passing over a file mark it, without opening it first.
  const passes = Boolean(passing);
  useEffect(() => {
    if (!passes) return undefined;
    const mark = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey || event.altKey || (key !== 'i' && key !== 'o')) return;
      if ((event.target as HTMLElement).closest?.('input,textarea') || at.current === undefined)
        return;
      event.preventDefault();
      event.stopPropagation();
      void run('project.setMarks', {
        item: entry.item,
        [key === 'i' ? 'in' : 'out']: ticks(at.current),
      });
    };
    window.addEventListener('keydown', mark, true);
    return () => window.removeEventListener('keydown', mark, true);
  }, [passes, entry.item]);

  const shown = cover ?? passing?.url ?? url;
  if (shown && !none)
    return (
      <Box
        onPointerMove={(event) => {
          if (!scrub || !length || event.buttons || cover) return;
          const box = event.currentTarget.getBoundingClientRect();
          void pass((event.clientX - box.left) / box.width);
        }}
        onPointerLeave={leave}
        sx={{ width: 1, height: 1, position: 'relative' }}
      >
        <Box
          component="img"
          src={shown}
          alt=""
          draggable={false}
          sx={{ width: 1, height: 1, objectFit: 'contain', display: 'block' }}
        />
        {passing && (
          <Box
            sx={{ position: 'absolute', top: 0, bottom: 0, width: '1px', bgcolor: 'primary.main' }}
            style={{ left: `${passing.share * 100}%` }}
          />
        )}
      </Box>
    );
  return (
    <Icon
      icon={
        entry.children
          ? 'material-symbols:folder-outline-rounded'
          : entry.type === 'Audio'
            ? 'material-symbols:music-note-rounded'
            : (ICONS[entry.type] ?? 'material-symbols:movie-outline-rounded')
      }
      width={22}
    />
  );
}
