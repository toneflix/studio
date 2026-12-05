import type { AudioEngine } from '@toneflix/studio-audio';
import { Emitter, type Grid } from '@toneflix/studio-core';
import { BridgeClient, type BridgeClientOptions } from './bridge-client.ts';
import { LinkSync } from './link-sync.ts';
import { MidiClockIn } from './midi-clock-in.ts';
import { MidiClockOut } from './midi-clock-out.ts';
import { ReaperSync, type ReaperTimeline } from './reaper-sync.ts';

export interface StudioSyncOptions {
  /** Bars and tempo that clocks count on; the engine's metronome grid by default */
  grid?: Grid;
  /**
   * Sets the session's tempo when a followed clock changes it, for example on the
   * timeline and the engine both. Sets `grid`'s tempo when left out.
   */
  setTempo?: (bpm: number) => void;
  /** Asks the browser for MIDI access; `navigator.requestMIDIAccess` by default */
  requestMidi?: () => Promise<MIDIAccess>;
  /** How to reach the bridge app that links to Ableton Link and REAPER */
  bridge?: BridgeClientOptions;
  /** The timeline that live REAPER sync edits; REAPER sync is off without it */
  timeline?: ReaperTimeline;
  /** Gets the audio of each file that comes from REAPER, for example to draw its waveform */
  onSource?: (id: string, buffer: AudioBuffer) => void;
}

/** A MIDI port that clock can go to or come from. */
export interface MidiPort {
  id: string;
  name: string;
}

export interface StudioSyncEvents extends Record<string, unknown> {
  /** Something about sync changed: a port, a connection or the followed tempo */
  change: Record<string, never>;
}

/**
 * Everything that keeps a session in step with other music software and gear, in one
 * place for a settings panel: MIDI clock out to one output and in from one input, and
 * Ableton Link and live REAPER projects through the bridge app.
 */
export class StudioSync extends Emitter<StudioSyncEvents> {
  readonly engine: AudioEngine;
  readonly grid: Grid;
  private readonly setTempo: (bpm: number) => void;
  private readonly requestMidi?: () => Promise<MIDIAccess>;
  private access: MIDIAccess | null = null;
  private accessError: unknown = null;
  private out: { port: MIDIOutput; clock: MidiClockOut } | null = null;
  private in: { port: MIDIInput; clock: MidiClockIn; off: () => void } | null = null;
  private readonly bridgeOptions: BridgeClientOptions;
  private bridgeClient: BridgeClient | null = null;
  private link: { sync: LinkSync; off: () => void } | null = null;
  private readonly timeline?: ReaperTimeline;
  private readonly onSource?: (id: string, buffer: AudioBuffer) => void;
  private reaper: { sync: ReaperSync; off: () => void } | null = null;

  constructor(engine: AudioEngine, options: StudioSyncOptions = {}) {
    super();
    this.engine = engine;
    this.grid = options.grid ?? engine.metronome.grid;
    this.setTempo = options.setTempo ?? ((bpm) => this.grid.set({ bpm }));
    this.bridgeOptions = options.bridge ?? {};
    this.timeline = options.timeline;
    this.onSource = options.onSource;
    this.requestMidi = options.requestMidi ?? (typeof navigator !== 'undefined' && navigator.requestMIDIAccess ? () => navigator.requestMIDIAccess() : undefined);
  }

  /** Whether the browser can use MIDI at all. */
  get midiSupported() {
    return !!this.requestMidi;
  }

  /** Whether MIDI access was granted. */
  get midiReady() {
    return !!this.access;
  }

  /** Why MIDI access failed, if it did. */
  get midiError() {
    return this.accessError;
  }

  /** Ports clock can go to. */
  get outputs(): MidiPort[] {
    return this.access ? [...this.access.outputs.values()].map(port) : [];
  }

  /** Ports clock can come from. */
  get inputs(): MidiPort[] {
    return this.access ? [...this.access.inputs.values()].map(port) : [];
  }

  /** The output clock goes to, if any. */
  get clockOutput() {
    return this.out ? port(this.out.port) : null;
  }

  /** The input clock is followed from, if any. */
  get clockInput() {
    return this.in ? port(this.in.port) : null;
  }

  /** The followed clock's tempo, once known. */
  get clockTempo() {
    return this.in?.clock.bpm ?? null;
  }

  /** Whether any kind of sync is on. */
  get active() {
    return !!(this.out || this.in || this.link || this.reaper);
  }

  /** The connection to the bridge app, made the first time something needs it. */
  get bridge() {
    if (!this.bridgeClient) {
      this.bridgeClient = new BridgeClient(this.bridgeOptions);
      this.bridgeClient.on('status', () => this.emit('change', {}));
    }

    return this.bridgeClient;
  }

  /** Whether the studio is in an Ableton Link session, or trying to join one. */
  get linkEnabled() {
    return !!this.link;
  }

  /** The Link session, once joined. */
  get linkState() {
    return this.link?.sync.state ?? null;
  }

  /** Whether live REAPER sync can be used: it needs the `timeline` option. */
  get reaperSupported() {
    return !!this.timeline;
  }

  /** Whether live REAPER sync is on, waiting for REAPER or not. */
  get reaperEnabled() {
    return !!this.reaper;
  }

  /** Live REAPER sync, while it is on. */
  get reaperSync() {
    return this.reaper?.sync ?? null;
  }

  /** Keep the session and the project open in REAPER in step, or stop. */
  setReaper(enabled: boolean) {
    this.reaper?.off();
    this.reaper?.sync.destroy();
    this.reaper = null;

    if (enabled && this.timeline) {
      const sync = new ReaperSync(this.timeline, this.engine, this.bridge, { grid: this.grid, setTempo: this.setTempo, onSource: this.onSource });

      this.reaper = { sync, off: sync.on('change', () => this.emit('change', {})) };
    }

    this.closeIdleBridge();
    this.emit('change', {});
  }

  /** Join or leave an Ableton Link session through the bridge. */
  setLink(enabled: boolean) {
    this.link?.off();
    this.link?.sync.destroy();
    this.link = null;

    if (enabled) {
      const sync = new LinkSync(this.engine, this.bridge, { grid: this.grid, setTempo: this.setTempo });

      this.link = { sync, off: sync.on('change', () => this.emit('change', {})) };
    }

    this.closeIdleBridge();
    this.emit('change', {});
  }

  /** Ask for MIDI access, once; the browser may ask the user. Resolves whether it was granted. */
  async enableMidi() {
    if (this.access) return true;
    if (!this.requestMidi) return false;

    try {
      this.access = await this.requestMidi();
      this.accessError = null;
      this.access.addEventListener('statechange', () => this.portsChanged());
    } catch (error) {
      this.accessError = error;
    }

    this.emit('change', {});

    return !!this.access;
  }

  /** Send MIDI clock to an output by id, or stop sending with null. */
  async sendClock(id: string | null) {
    this.out?.clock.destroy();
    this.out = null;

    const output = id && (await this.enableMidi()) ? this.access!.outputs.get(id) : undefined;

    if (output) this.out = { port: output, clock: new MidiClockOut(this.engine, output, { grid: this.grid }) };
    this.emit('change', {});
  }

  /** Follow MIDI clock from an input by id, or stop following with null. */
  async followClock(id: string | null) {
    this.in?.off();
    this.in?.clock.destroy();
    this.in = null;

    const input = id && (await this.enableMidi()) ? this.access!.inputs.get(id) : undefined;

    if (input) {
      const clock = new MidiClockIn(this.engine, input, { grid: this.grid, onTempo: this.setTempo });

      this.in = { port: input, clock, off: clock.on('tempo', () => this.emit('change', {})) };
    }

    this.emit('change', {});
  }

  /** Turn every kind of sync off. */
  destroy() {
    void this.sendClock(null);
    void this.followClock(null);
    this.setLink(false);
    this.setReaper(false);
    this.removeAllListeners();
  }

  /** Let go of the bridge when nothing uses it. */
  private closeIdleBridge() {
    if (!this.link && !this.reaper) this.bridgeClient?.close();
  }

  /** A port came or went: let go of one that was unplugged. */
  private portsChanged() {
    if (this.out && this.out.port.state === 'disconnected') void this.sendClock(null);
    if (this.in && this.in.port.state === 'disconnected') void this.followClock(null);

    this.emit('change', {});
  }
}

const port = (p: MIDIPort): MidiPort => ({ id: p.id, name: p.name || p.id });
