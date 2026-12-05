import { Emitter, Grid } from '@toneflix/studio-core';
import type { AudioEngineEvents } from '@toneflix/studio-audio';
import type { SyncEngine } from '../src/midi-clock-out.ts';

/** Just enough of an engine and its clock for sync code: time moves only when a test says so. */
export class FakeEngine extends Emitter<AudioEngineEvents> {
  readonly context = {
    currentTime: 0,
    // Context time t is heard at page time 1000 + t * 1000
    getOutputTimestamp: () => ({ contextTime: this.context.currentTime, performanceTime: 1000 + this.context.currentTime * 1000 }),
  };
  readonly metronome = { grid: new Grid({ bpm: 120 }) };
  loop: { start: number; end: number } | null = null;
  clock: { origin: number; start: number } | null = null;
  plays: [number, number | undefined][] = [];
  private paused = 0;

  get isPlaying() {
    return !!this.clock;
  }

  get time() {
    return this.clock ? this.clock.origin + Math.max(0, this.context.currentTime - this.clock.start) : this.paused;
  }

  async play(from = this.time, options: { at?: number } = {}) {
    this.plays.push([from, options.at]);
    this.clock = { origin: from, start: options.at ?? this.context.currentTime };
    this.emit('play', { time: from });
  }

  pause() {
    this.paused = this.time;
    this.clock = null;
    this.emit('pause', { time: this.paused });
  }

  seek(time: number) {
    if (this.clock) this.clock = { origin: time, start: this.context.currentTime };
    else this.paused = time;

    this.emit('seek', { time });
  }

  fire<K extends keyof AudioEngineEvents>(event: K, payload: AudioEngineEvents[K]) {
    this.emit(event, payload);
  }

  get asEngine() {
    return this as unknown as SyncEngine;
  }
}

/** Collects what is sent to a MIDI output, with times in seconds of context time. */
export const fakeOutput = () => {
  const sent: [number[], number | undefined][] = [];

  return {
    sent,
    send: (data: number[], when?: number) => void sent.push([data, when === undefined ? undefined : +((when - 1000) / 1000).toFixed(4)]),
  };
};
