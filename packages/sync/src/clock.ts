import type { Grid } from '@toneflix/studio-core';

/** MIDI clock ticks in one quarter note. */
export const PPQN = 24;

/** MIDI clock ticks in one MIDI beat (a sixteenth note), the unit of song position pointers. */
export const TICKS_PER_SIXTEENTH = PPQN / 4;

/** MIDI real-time and system common status bytes used for clock sync. */
export const MIDI_CLOCK = {
  tick: 0xf8,
  start: 0xfa,
  continue: 0xfb,
  stop: 0xfc,
  songPosition: 0xf2,
} as const;

/** The highest song position a pointer can carry, in sixteenths. */
const MAX_SONG_POSITION = 0x3fff;

/** The song position pointer message for a number of sixteenths from the start. */
export const songPositionMessage = (sixteenths: number) => {
  const value = Math.min(MAX_SONG_POSITION, Math.max(0, Math.floor(sixteenths)));

  return [MIDI_CLOCK.songPosition, value & 0x7f, (value >> 7) & 0x7f];
};

/** Sixteenths from the start carried by a song position pointer's two data bytes. */
export const readSongPosition = (lsb: number, msb: number) => (lsb & 0x7f) | ((msb & 0x7f) << 7);

/** Whole sixteenths from the start to a timeline time, through every tempo change. */
export const sixteenthsAt = (grid: Grid, time: number) => Math.floor(grid.quarters(time) * 4 + 1e-9);

/** The timeline time a number of clock ticks from the start falls at. */
export const timeAtTicks = (grid: Grid, ticks: number) => grid.timeAtQuarters(ticks / PPQN);

/** A clock tick on the timeline: its count from the start and its time. */
export interface Tick {
  index: number;
  time: number;
}

/**
 * The clock ticks from `from` up to, not including, `to` on the timeline, starting no
 * earlier than tick `after + 1`. Tempo changes are followed, so ticks always fall on
 * the grid's beats.
 */
export const ticksBetween = (grid: Grid, from: number, to: number, after = -1): Tick[] => {
  const ticks: Tick[] = [];
  let index = Math.max(after + 1, Math.ceil(grid.quarters(from) * PPQN - 1e-9));

  for (let time = timeAtTicks(grid, index); time < to - 1e-9; time = timeAtTicks(grid, ++index)) ticks.push({ index, time });

  return ticks;
};

/**
 * Follows the tempo of an incoming clock from the times its ticks arrive, averaged
 * over a window of ticks so jitter in delivery evens out.
 */
export class TempoTracker {
  private readonly times: number[] = [];
  private readonly window: number;

  /** `window` is the number of tick gaps averaged, two quarter notes by default. */
  constructor(window = PPQN * 2) {
    this.window = window;
  }

  /** Note a tick that arrived at `time`, in milliseconds. */
  tick(time: number) {
    const last = this.times.at(-1);

    // A gap longer than a beat at 20 BPM means the clock stopped and started again
    if (last !== undefined && (time < last || time - last > 125)) this.times.length = 0;

    this.times.push(time);
    if (this.times.length > this.window + 1) this.times.shift();
  }

  /** Quarter notes per minute, or null until enough ticks have arrived. */
  get bpm() {
    if (this.times.length < PPQN / 2 + 1) return null;

    const gap = (this.times.at(-1)! - this.times[0]!) / (this.times.length - 1);

    return gap > 0 ? 60000 / (gap * PPQN) : null;
  }

  reset() {
    this.times.length = 0;
  }
}
