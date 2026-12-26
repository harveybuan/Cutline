// One monotonic clock for the media, timecode, playhead and keyboard commands.
import { useSyncExternalStore } from 'react';

import { FPS, round } from './editor-timeline';

export class EditorClock {
  private listeners = new Set<() => void>();
  private time = 0;
  private playing = false;
  private frame = 0;
  private audio?: AudioContext;
  private held = false;
  private origin = 0;
  private from = 0;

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

  /** Freeze time while a YouTube clip buffers, so the timeline never runs ahead of the picture. */
  hold = (held: boolean) => {
    if (this.held === held) return;
    this.held = held;
    this.rebase();
  };

  /** Follow the time the YouTube player really reached. */
  follow = (time: number) => {
    if (!this.playing || Math.abs(time - this.time) < 0.06) return;
    this.time = round(Math.max(0, time));
    this.rebase();
    this.notify();
  };

  private rebase = () => {
    this.origin = performance.now();
    this.from = this.time;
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
    this.rebase();
    const tick = (now: number) => {
      const t = this.held ? this.time : Math.max(0, now - this.origin) / 1000 + this.from;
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
