import { passesBetween, timelineAt, type AudioEngine } from '@toneflix/studio-audio';
import type { Grid } from '@toneflix/studio-core';
import { MIDI_CLOCK, sixteenthsAt, songPositionMessage, ticksBetween, TICKS_PER_SIXTEENTH } from './clock.ts';
import { pageTimeAt } from './timing.ts';

/** The parts of an engine that clock sync reads and drives. */
export type SyncEngine = Pick<AudioEngine, 'context' | 'clock' | 'loop' | 'isPlaying' | 'time' | 'on' | 'play' | 'pause' | 'seek' | 'metronome'>;

/** Where clock messages go: a Web MIDI output, or anything with the same `send`. */
export type ClockOutput = Pick<MIDIOutput, 'send'>;

export interface MidiClockOutOptions {
  /** Bars and tempo to count ticks on; the engine's metronome grid by default */
  grid?: Grid;
  /** Seconds of ticks sent ahead, 0.1 by default */
  lookahead?: number;
  /** Milliseconds between scheduling runs, 20 by default */
  interval?: number;
  /** Milliseconds added to every message's time; negative sends earlier, for slow receivers */
  offset?: number;
}

/** How far apart two timeline times may be and still count as the same moment of playback. */
const SAME_MOMENT = 0.06;

/**
 * Sends MIDI clock from the engine, so a desktop DAW, drum machine or synth set to
 * follow it plays in step: 24 ticks a quarter note at the grid's tempo, Start, Stop and
 * Continue with playback, and song position pointers on seeks and loops.
 */
export class MidiClockOut {
  private readonly engine: SyncEngine;
  private output: ClockOutput;
  private readonly grid: Grid;
  private readonly lookahead: number;
  private readonly offset: number;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly unsubscribe: (() => void)[];
  private running = false;
  /** The play run ticks were scheduled for */
  private run: { origin: number; start: number } | null = null;
  /** Play time, from the run's start, scheduled up to */
  private scheduledTo = 0;
  /** The last tick sent: its count and timeline time, and the context time it plays at */
  private last = { index: -1, time: 0, at: 0 };

  constructor(engine: SyncEngine, output: ClockOutput, options: MidiClockOutOptions = {}) {
    this.engine = engine;
    this.output = output;
    this.grid = options.grid ?? engine.metronome.grid;
    this.lookahead = options.lookahead ?? 0.1;
    this.offset = options.offset ?? 0;
    this.unsubscribe = [
      engine.on('play', () => this.pump()),
      engine.on('pause', () => this.halt()),
      engine.on('end', () => this.halt()),
      engine.on('seek', ({ time }) => (engine.isPlaying ? this.pump() : this.send(songPositionMessage(sixteenthsAt(this.grid, time))))),
    ];
    this.timer = setInterval(() => this.pump(), options.interval ?? 20);
    if (!engine.isPlaying) this.send(songPositionMessage(sixteenthsAt(this.grid, engine.time)));
    this.pump();
  }

  /** Send to another output from now on. */
  setOutput(output: ClockOutput) {
    if (this.running) this.send([MIDI_CLOCK.stop]);

    this.output = output;
    this.running = false;
    this.run = null;
    this.pump();
  }

  /** Stop sending; a running receiver is told to stop. */
  destroy() {
    clearInterval(this.timer);
    for (const off of this.unsubscribe) off();

    this.halt();
  }

  /** Schedule the ticks for the next stretch of playback. */
  private pump() {
    const { engine } = this;
    const clock = engine.clock;

    if (!clock) return this.halt();
    if (!this.run || clock.origin !== this.run.origin || clock.start !== this.run.start) this.follow(clock);

    const until = engine.context.currentTime - clock.start + this.lookahead;

    for (const pass of passesBetween(clock.origin, engine.loop, this.scheduledTo, until)) {
      const at = (time: number) => clock.start + pass.at + time - pass.start;

      // Back at the loop's start: receivers jump there too
      if (pass.at > 0 && pass.from === pass.start) this.relocate(pass.start, at(pass.start));

      for (const tick of ticksBetween(this.grid, pass.from, pass.to, this.last.index)) {
        this.send([MIDI_CLOCK.tick], at(tick.time));
        this.last = { index: tick.index, time: tick.time, at: at(tick.time) };
      }
    }

    this.scheduledTo = Math.max(this.scheduledTo, until);
  }

  /**
   * Take up a new run of playback. When it carries straight on from what was sent, as
   * after an edit while playing, ticks simply continue; otherwise receivers move to it.
   */
  private follow(clock: { origin: number; start: number }) {
    const { engine } = this;
    const lastAt = this.last.at - clock.start;
    const then = lastAt >= 0 ? timelineAt(clock.origin, engine.loop, lastAt) : clock.origin + lastAt;
    const carriesOn = this.running && Math.abs(then - this.last.time) < SAME_MOMENT;

    this.run = clock;
    this.scheduledTo = carriesOn ? Math.max(0, lastAt) : 0;
    if (!carriesOn) this.relocate(clock.origin, clock.start, !this.running);
  }

  /** Move receivers to a timeline time at a context time: Stop, a song position, then Start or Continue. */
  private relocate(time: number, at: number, fresh = false) {
    const sixteenths = sixteenthsAt(this.grid, time);
    const message = sixteenths === 0 && fresh ? MIDI_CLOCK.start : MIDI_CLOCK.continue;

    if (this.running) this.send([MIDI_CLOCK.stop], at - 0.002);
    if (message === MIDI_CLOCK.continue) this.send(songPositionMessage(sixteenths), at - 0.001);

    this.send([message], at);
    this.running = true;
    this.last = { index: sixteenths * TICKS_PER_SIXTEENTH - 1, time, at };
  }

  /** Tell receivers playback stopped. */
  private halt() {
    if (this.running) this.send([MIDI_CLOCK.stop]);

    this.running = false;
    this.run = null;
    this.scheduledTo = 0;
  }

  /** Send a message now, or at a context time. */
  private send(data: number[], at?: number) {
    const when = at === undefined ? undefined : Math.max(0, pageTimeAt(this.engine.context, at) + this.offset);

    try {
      this.output.send(data, when);
    } catch {
      // A device unplugged mid-send; the next run tries again
    }
  }
}
