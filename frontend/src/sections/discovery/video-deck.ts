// One of the two videos behind the edit, and what the timeline last asked of it.
import type { Box as Area } from '../editor/editor-hole';

import { call, inWindow } from '../studio/studio-api';

export type Wish = { id: string; play: boolean; volume: number; time: () => number };
export type State = {
  Id: string;
  Cued: boolean;
  Started: boolean;
  Time: number;
  Playing: boolean;
  Ready: boolean;
  Ad: boolean;
  Skip: boolean;
};

/** A waiting video starts this long before its cut, unseen and silent, so it is moving on time. */
const LEAD = 0.4;

export class VideoDeck {
  /** The clip this video is showing or waiting at. */
  clip = '';
  wish?: Wish;
  state?: State;
  sentAt = 0;
  sentVolume = 0;
  waits = 0;
  /** Seconds between where it waits and the clip's first frame. */
  lead = 0;
  /** How long YouTube takes to start moving, learned from each start. */
  lag = 0.15;
  private rolledAt = 0;
  private learned = false;
  private spot = '';
  private queue = Promise.resolve();
  private sending = false;
  private again = false;

  constructor(readonly slot: number) {}

  place(area: Area) {
    const [x, y, width, height] = [area.left, area.top, area.width, area.height].map(Math.round);
    const spot = [x, y, width, height].join();
    if (spot === this.spot) return;
    this.spot = spot;
    this.move({ x, y, width, height }, true);
  }

  /** Wait silently just before a clip's first frame. */
  park(clip: string, id: string, first: number) {
    const at = Math.max(0, first - LEAD);
    this.clip = clip;
    this.lead = first - at;
    this.rolledAt = 0;
    this.learned = false;
    this.wish = { id, play: false, volume: 0, time: () => at };
    this.send();
  }

  /** Start moving once the cut is near. */
  approach(left: number) {
    if (this.rolledAt || !this.wish || left > this.lead + this.lag || !this.waitsFor(this.clip))
      return;
    this.rolledAt = performance.now();
    this.wish = { ...this.wish, play: true };
    this.send();
  }

  private move(box: { x: number; y: number; width: number; height: number }, visible: boolean) {
    const bounds = inWindow({ ...box, viewport: window.innerHeight });
    this.queue = this.queue
      .then(() => call('place_player', { slot: this.slot, bounds, visible }))
      .catch(() => {});
  }

  /** Dragging the playhead asks for many frames. Send one at a time and always the latest. */
  send = async () => {
    if (!this.spot) return;
    if (this.sending) {
      this.again = true;
      return;
    }
    this.sending = true;
    do {
      this.again = false;
      const w = this.wish;
      if (w) {
        this.sentAt = Date.now();
        this.sentVolume = w.volume;
        await this.queue;
        const { id, play, volume } = w;
        await call('cue_player', { slot: this.slot, id, time: w.time(), play, volume }).catch(
          () => {}
        );
      }
    } while (this.again);
    this.sending = false;
  };

  /** Ask the video where it is. Answers false while it is still opening. */
  async read(): Promise<boolean> {
    if (!this.spot || !this.wish) return false;
    try {
      this.state = await call<State>('player_state', { slot: this.slot });
    } catch {
      this.state = undefined;
    }
    if (this.rolledAt && !this.learned && this.state?.Playing) {
      const ran = this.state.Time - this.wish.time();
      const late = (performance.now() - this.rolledAt) / 1000 - ran;
      if (ran > 0.03) {
        this.learned = true;
        if (late > 0 && late < 0.6) this.lag = (this.lag + late) / 2;
      }
    }
    const here = !!this.state?.Cued && this.state.Id === this.wish?.id;
    this.waits = here && this.state?.Ready ? 0 : this.waits + 1;
    // A new address takes a moment to answer. Asking again too soon would restart it.
    if (!here && (this.state?.Id === this.wish?.id || this.waits % 40 === 1)) this.send();
    return here;
  }

  /** It has shown a frame of this video, so there is a real picture to look at. */
  shows(id: string) {
    return this.state?.Id === id && this.state.Started && !this.state.Ad;
  }

  /** It is at the start of this clip, standing or already moving. */
  waitsFor(clip: string) {
    const { state, wish } = this;
    return (
      this.clip === clip &&
      !!wish &&
      this.shows(wish.id) &&
      Math.abs(state!.Time - wish.time()) < (this.rolledAt ? LEAD + 0.6 : 0.1)
    );
  }

  /** Stop and go silent where it is. */
  rest() {
    if (!this.wish?.play && !this.wish?.volume) return;
    const at = this.state?.Time ?? this.wish.time();
    this.wish = { ...this.wish, play: false, volume: 0, time: () => at };
    this.send();
  }

  close() {
    this.rest();
    if (this.spot) this.move({ x: 0, y: 0, width: 40, height: 24 }, false);
    this.spot = '';
  }
}
