import { Emitter, type Grid } from '@toneflix/studio-core';
import { MIDI_CLOCK, PPQN, readSongPosition, TempoTracker, TICKS_PER_SIXTEENTH, timeAtTicks } from './clock.ts';
import type { SyncEngine } from './midi-clock-out.ts';
import { contextTimeAt } from './timing.ts';

/** Where clock messages come from: a Web MIDI input, or anything that fires the same `midimessage` events. */
export type ClockInput = Pick<MIDIInput, 'addEventListener' | 'removeEventListener'>;

export interface MidiClockInOptions {
  /** Bars and tempo that ticks are counted on; the engine's metronome grid by default */
  grid?: Grid;
  /**
   * Called with the incoming tempo when it changes, rounded to a tenth of a BPM. Leave
   * it out to set the grid's tempo; pass `false` to keep the session's own tempo.
   */
  onTempo?: ((bpm: number) => void) | false;
  /** Seconds playback may drift from the clock before it is pulled back in step, 0.03 by default */
  tolerance?: number;
  /** Milliseconds added to incoming times; positive plays later, for receivers with slow output */
  offset?: number;
}

export interface MidiClockInEvents extends Record<string, unknown> {
  /** The incoming tempo changed */
  tempo: { bpm: number };
  /** The clock started, continued or stopped */
  transport: { playing: boolean };
}

/** Smallest change in tempo, in BPM, that is passed on */
const TEMPO_STEP = 0.3;

/**
 * Follows MIDI clock from a desktop DAW or hardware: Start, Continue and Stop drive
 * playback, song position pointers move the playhead, the tempo follows the ticks, and
 * playback is nudged back in step when it drifts from the clock.
 */
export class MidiClockIn extends Emitter<MidiClockInEvents> {
  private readonly engine: SyncEngine;
  private input: ClockInput;
  private readonly grid: Grid;
  private readonly onTempo: ((bpm: number) => void) | false;
  private readonly tolerance: number;
  private readonly offset: number;
  private readonly tracker = new TempoTracker();
  /** Ticks from the start of the song to the next tick */
  private ticks = 0;
  /** Waiting for the first tick after Start or Continue */
  private starting = false;
  private running = false;
  private lastTempo: number | null = null;

  constructor(engine: SyncEngine, input: ClockInput, options: MidiClockInOptions = {}) {
    super();
    this.engine = engine;
    this.input = input;
    this.grid = options.grid ?? engine.metronome.grid;
    this.onTempo = options.onTempo === undefined ? (bpm) => this.grid.set({ bpm }) : options.onTempo;
    this.tolerance = options.tolerance ?? 0.03;
    this.offset = options.offset ?? 0;
    input.addEventListener('midimessage', this.listener);
  }

  /** The incoming tempo, once enough ticks have arrived. */
  get bpm() {
    return this.lastTempo;
  }

  /** Whether the clock is running. */
  get playing() {
    return this.running;
  }

  /** Follow another input from now on. */
  setInput(input: ClockInput) {
    this.input.removeEventListener('midimessage', this.listener);
    this.input = input;
    this.tracker.reset();
    input.addEventListener('midimessage', this.listener);
  }

  /** Act on one MIDI message that arrived at a page time in milliseconds. */
  receive(data: ArrayLike<number>, time: number) {
    switch (data[0]) {
      case MIDI_CLOCK.tick:
        return this.tick(time + this.offset);
      case MIDI_CLOCK.start:
        this.ticks = 0;
        this.starting = true;
        return;
      case MIDI_CLOCK.continue:
        this.starting = true;
        return;
      case MIDI_CLOCK.stop:
        return this.stop();
      case MIDI_CLOCK.songPosition:
        this.ticks = readSongPosition(data[1] ?? 0, data[2] ?? 0) * TICKS_PER_SIXTEENTH;
        if (!this.running) this.engine.seek(timeAtTicks(this.grid, this.ticks));
    }
  }

  destroy() {
    this.input.removeEventListener('midimessage', this.listener);
    this.removeAllListeners();
  }

  private readonly listener = (event: Event) => {
    const { data, timeStamp } = event as MIDIMessageEvent;

    if (data?.length) this.receive(data, timeStamp || performance.now());
  };

  private tick(time: number) {
    this.tracker.tick(time);
    this.followTempo();

    const at = contextTimeAt(this.engine.context, time);
    const position = timeAtTicks(this.grid, this.ticks);

    if (this.starting) {
      this.starting = false;
      this.running = true;
      void this.engine.play(position, { at });
      this.emit('transport', { playing: true });
    } else if (this.running && this.ticks % (PPQN / 2) === 0) {
      // Checked every eighth note: far enough apart that a correction settles first
      const heard = this.engine.clock ? this.engine.clock.origin + at - this.engine.clock.start : null;

      if (heard === null || Math.abs(heard - position) > this.tolerance) void this.engine.play(position, { at });
    }

    this.ticks++;
  }

  private stop() {
    this.starting = false;
    if (!this.running) return;

    this.running = false;
    this.engine.pause();
    this.emit('transport', { playing: false });
  }

  private followTempo() {
    const bpm = this.tracker.bpm;
    if (bpm === null || (this.lastTempo !== null && Math.abs(bpm - this.lastTempo) < TEMPO_STEP)) return;

    this.lastTempo = Math.round(bpm * 10) / 10;
    if (this.onTempo) this.onTempo(this.lastTempo);

    this.emit('tempo', { bpm: this.lastTempo });
  }
}
