// One monotonic clock for the media, timecode, playhead and keyboard commands.
import { useSyncExternalStore } from 'react';

import { FPS, round } from './editor-timeline';

export class EditorClock {
  private listeners = new Set<() => void>();
  private time = 0;
  private playing = false;
  private frame = 0;
  private audio?: AudioContext;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  read = () => this.time;
  running = () => this.playing;
  context = () => this.audio;
  private notify = () => this.listeners.forEach((fn) => fn());

  stop = () => {
    cancelAnimationFrame(this.frame);
    if (this.playing) {
      this.playing = false;
      this.notify();
    }
  };

  seek = (time: number) => {
    this.stop();
    this.time = round(Math.max(0, time));
    this.notify();
  };

  play = (end: number, start = 0) => {
    if (end <= start) return;
    this.stop();
    // Create only in a user gesture. Native playback covers unity gain.
    if (typeof AudioContext !== 'undefined') {
      this.audio ??= new AudioContext();
      if (this.audio.state !== 'running') void this.audio.resume().catch(() => {});
    }
    if (this.time >= end || this.time < start) this.time = start;
    this.playing = true;
    const origin = performance.now();
    const from = this.time;
    const tick = (now: number) => {
      const t = Math.max(0, now - origin) / 1000 + from;
      if (t >= end) {
        this.seek(end);
        return;
      }
      if (t - this.time >= 1 / (FPS * 2)) {
        this.time = t;
        this.notify();
      }
      if (this.playing) this.frame = requestAnimationFrame(tick);
    };
    this.notify();
    this.frame = requestAnimationFrame(tick);
  };

  dispose = () => {
    this.stop();
    void this.audio?.close();
    this.audio = undefined;
  };
}

export function usePosition(clock: EditorClock) {
  return useSyncExternalStore(clock.subscribe, clock.read, clock.read);
}

export function usePlaying(clock: EditorClock) {
  return useSyncExternalStore(clock.subscribe, clock.running, clock.running);
}
