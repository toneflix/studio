import { Emitter, type Grid } from '@toneflix/studio-core';
import type { BridgeClient } from './bridge-client.ts';
import type { LinkState } from './bridge-protocol.ts';
import type { SyncEngine } from './midi-clock-out.ts';
import { contextTimeAt, pageTimeAt } from './timing.ts';

export interface LinkSyncOptions {
  /** Bars and tempo to line up with the Link session; the engine's metronome grid by default */
  grid?: Grid;
  /** Sets the session's tempo when Link changes it; sets `grid`'s tempo when left out */
  setTempo?: (bpm: number) => void;
  /** Beats in a bar that phrases line up on; the grid's beats per bar when left out */
  quantum?: number;
  /** Seconds playback may drift from the session before it is pulled back, 0.02 by default */
  tolerance?: number;
  /** Milliseconds added to the session's timing; positive plays later */
  offset?: number;
}

export interface LinkSyncEvents extends Record<string, unknown> {
  /** The session changed: tempo, peers or play state */
  change: { state: LinkState | null };
}

/** Milliseconds between phase checks while playing */
const CHECK_EVERY = 500;
/** Seconds ahead that a correction is scheduled, so it can start on time */
const LEAD = 0.06;

/** `value` wrapped into the range from minus half of `size` to half of it. */
const wrap = (value: number, size: number) => value - size * Math.round(value / size);

/**
 * Joins an Ableton Link session through the bridge: the tempo is shared both ways,
 * playing and stopping go together (with Start Stop Sync on in the other apps), and
 * playback lines its bars up with the session's phase.
 */
export class LinkSync extends Emitter<LinkSyncEvents> {
  private readonly engine: SyncEngine;
  private readonly bridge: BridgeClient;
  private readonly grid: Grid;
  private readonly setTempo: (bpm: number) => void;
  private readonly quantumOption?: number;
  private readonly tolerance: number;
  private readonly offset: number;
  private readonly unsubscribe: (() => void)[];
  private session: (LinkState & { at: number }) | null = null;
  /** The tempo last agreed with the session */
  private tempo: number | null = null;
  private lastCheck = 0;
  /** A tempo sent to the session that it has not taken up yet, and until when to wait for it */
  private sent: { bpm: number; until: number } | null = null;
  /** Play state changes made here, so the echo from Link is not acted on */
  private ownPlaying: boolean | null = null;

  constructor(engine: SyncEngine, bridge: BridgeClient, options: LinkSyncOptions = {}) {
    super();
    this.engine = engine;
    this.bridge = bridge;
    this.grid = options.grid ?? engine.metronome.grid;
    this.setTempo = options.setTempo ?? ((bpm) => this.grid.set({ bpm }));
    this.quantumOption = options.quantum;
    this.tolerance = options.tolerance ?? 0.02;
    this.offset = options.offset ?? 0;
    this.unsubscribe = [
      bridge.on('message', (message) => {
        if (message.type === 'link:state') this.receive(message);
        else if (message.type === 'link:off') this.lost();
        else if (message.type === 'hello') this.enable();
      }),
      bridge.on('status', ({ status }) => status !== 'open' && this.lost()),
      engine.on('play', () => this.localPlay(true)),
      engine.on('pause', () => this.localPlay(false)),
    ];

    bridge.open();
    if (bridge.status === 'open') this.enable();
  }

  /** The Link session, once the bridge reports it. */
  get state(): LinkState | null {
    return this.session && { ...this.session, beat: this.beatAt(performance.now()) };
  }

  /** Leave the session. */
  destroy() {
    for (const off of this.unsubscribe) off();

    this.bridge.send({ type: 'link:enable', enabled: false });
    this.removeAllListeners();
  }

  private get quantum() {
    return this.quantumOption ?? this.grid.meter[0] * (4 / this.grid.meter[1]);
  }

  private enable() {
    this.bridge.send({ type: 'link:enable', enabled: true, bpm: this.grid.bpm, quantum: this.quantum });
  }

  /** The session's beat at a page time. */
  private beatAt(pageTime: number) {
    const s = this.session!;

    return s.beat + ((pageTime - s.at - this.offset) / 60000) * s.bpm;
  }

  private receive(state: LinkState) {
    const before = this.session;
    const now = performance.now();

    this.session = { ...state, at: now };
    this.followTempo(state.bpm);

    if (state.playing !== before?.playing) this.remotePlay(state.playing);
    if (state.playing && this.engine.isPlaying && now - this.lastCheck > CHECK_EVERY) {
      this.lastCheck = now;
      this.keepPhase();
    }

    if (!before || before.bpm !== state.bpm || before.peers !== state.peers || before.playing !== state.playing) this.emit('change', { state: this.state });
  }

  /** Share tempo both ways: a change here goes to the session, and the session's comes here. */
  private followTempo(bpm: number) {
    const local = this.grid.bpm;
    const now = performance.now();

    if (this.sent && (Math.abs(bpm - this.sent.bpm) < 5e-3 || now > this.sent.until)) this.sent = null;

    if (this.tempo !== null && Math.abs(local - this.tempo) > 5e-3) {
      this.tempo = local;
      this.sent = { bpm: local, until: now + 1000 };
      this.bridge.send({ type: 'link:set', bpm: local, quantum: this.quantum });
    } else if (!this.sent && (this.tempo === null || Math.abs(bpm - local) > 5e-3)) {
      this.tempo = bpm;
      // Link's tempo carries float noise, like 132.99995
      if (Math.abs(bpm - local) > 5e-3) this.setTempo(Math.round(bpm * 100) / 100);
    }
  }

  private localPlay(playing: boolean) {
    if (!this.session || this.session.playing === playing) return;

    this.ownPlaying = playing;
    this.bridge.send({ type: 'link:set', playing });
  }

  private remotePlay(playing: boolean) {
    if (this.ownPlaying === playing) {
      this.ownPlaying = null;
      return;
    }

    this.ownPlaying = null;
    if (!playing) return void (this.engine.isPlaying && this.engine.pause());
    if (this.engine.isPlaying) return;

    this.startOnBar();
  }

  /** Start from the bar the playhead is in, on the session's next bar line. */
  private startOnBar() {
    const now = performance.now();
    const beat = this.beatAt(now);
    const quantum = this.quantum;
    const next = Math.ceil(beat / quantum - 1e-6) * quantum;
    const wait = ((next - beat) * 60000) / this.session!.bpm;
    const quarters = this.grid.quarters(this.engine.time);
    const from = this.grid.timeAtQuarters(Math.floor(quarters / quantum + 1e-6) * quantum);
    const at = contextTimeAt(this.engine.context, now + wait);

    // Silent while waiting; the engine starts in step at the bar line
    void this.engine.play(from, { at });
  }

  /** Pull playback back in phase with the session when it drifts. */
  private keepPhase() {
    const { engine, grid } = this;
    const clock = engine.clock;
    if (!clock || !this.session) return;

    const at = engine.context.currentTime + LEAD;
    const ours = grid.quarters(clock.origin + at - clock.start);
    const theirs = this.beatAt(pageTimeAt(engine.context, at));
    const drift = wrap(ours - theirs, this.quantum);

    if ((Math.abs(drift) * 60) / this.session.bpm <= this.tolerance) return;

    void engine.play(grid.timeAtQuarters(ours - drift), { at });
  }

  private lost() {
    if (!this.session) return;

    this.session = null;
    this.tempo = null;
    this.emit('change', { state: null });
  }
}
