// The Script panel's side of the Source monitor: cueing it, playing in it and reading its moment.
import type { Pass, Take } from './pro-script-model';

import { useRef, useState, useEffect, useCallback } from 'react';

import { notify } from './engine';
import { anywhere } from './pro-pages';
import { perform } from './pro-fields';
import { nextPass } from './pro-script-model';
import { seconds } from './engine-types';

const video = () => anywhere<HTMLVideoElement>('video[data-monitor="source-video"]');
/** The moment being heard, in seconds. Null when the monitor has no player. */
export const heard = () => video()?.currentTime ?? null;
const wait = (ms: number) => new Promise((next) => setTimeout(next, ms));
const tell = (name: string, detail?: unknown) =>
  window.dispatchEvent(new CustomEvent(name, { detail }));

/** The monitor is made anew when it is shown, so wait until its player can be used. */
async function ready() {
  for (let tries = 0; tries < 40; tries += 1) {
    await wait(50);
    if ((video()?.readyState ?? 0) > 0) return;
  }
}
/** Hand the keys to the Source monitor, so that Space plays. */
export async function focusSource() {
  await wait(100);
  anywhere('[data-monitor="source"]')?.focus();
}

/** Play and Record: one run of the selected take in Source. */
export function usePass(item: number | undefined, onCue: () => void) {
  const [pass, setPass] = useState<Pass>();
  const now = useRef<Pass>(undefined);
  now.current = pass;

  const stop = useCallback(() => {
    if (now.current) tell('cutline-source-stop');
    now.current = undefined;
    setPass(undefined);
  }, []);

  const toggle = async (take: Take, line: number, recording: boolean) => {
    const next = nextPass(now.current, take, recording);
    if (next.command === 'stop') return stop();
    if (next.command === 'keep') return setPass(next.pass);
    stop();
    const found = await perform<{ time: number }>('script.cueLine', { item, take: take.id, line });
    if (!found) return undefined;
    onCue();
    await ready();
    tell('cutline-source-play', { item: take.source, from: seconds(found.time) });
    return setPass(next.pass);
  };

  // The run is over when the player pauses: at the end, or by the monitor's own controls.
  const running = pass && `${pass.take}`;
  useEffect(() => {
    if (!running) return undefined;
    let played = false;
    let idle = 0;
    const timer = setInterval(() => {
      const player = video();
      if (player && !player.paused) played = true;
      else if (played) setPass(undefined);
      else if ((idle += 1) > 25) {
        notify('Source did not start playing. Play it there, or try again', true);
        setPass(undefined);
      }
    }, 200);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => stop, [item, stop]);

  return { pass, toggle, stop };
}
