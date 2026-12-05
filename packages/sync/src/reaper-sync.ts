import { encodeWav, type AudioEngine } from '@toneflix/studio-audio';
import { Emitter, isNoteClip, type Grid, type TimelineModel } from '@toneflix/studio-core';
import type { BridgeClient } from './bridge-client.ts';
import type { ReaperState, ReaperTransport } from './bridge-protocol.ts';
import { applyReaperState, reaperStateOf } from './reaper-state.ts';

/** The parts of a timeline live sync reads and edits. */
export interface ReaperTimeline {
  readonly model: Pick<TimelineModel, 'state' | 'apply' | 'on'>;
  setSource(source: { id: string; duration?: number }): void;
}

export interface ReaperSyncOptions {
  /** Bars and tempo; the engine's metronome grid by default */
  grid?: Grid;
  /** Sets the session's tempo when REAPER's changes; sets `grid`'s tempo when left out */
  setTempo?: (bpm: number) => void;
  /** Gets the audio of each file that comes from REAPER, for example to draw its waveform */
  onSource?: (id: string, buffer: AudioBuffer) => void;
  /** Milliseconds edits are gathered for before they go to REAPER, 80 by default */
  delay?: number;
}

export interface ReaperSyncEvents extends Record<string, unknown> {
  /** REAPER connected or went away, or a file is on its way */
  change: { connected: boolean };
}

/** Undo label of edits that come from REAPER */
const FROM_REAPER = 'Edit in REAPER';
/** Seconds within which an incoming position counts as the one already playing */
const SAME_TIME = 0.08;

/**
 * Keeps a session and a REAPER project in step, live and both ways, through the bridge and
 * its REAPER script: audio tracks with their names, colours, mute, solo, volume, pan and
 * automation; clips with their place, length, offset, gain and fades; play, stop and the
 * play position; and the tempo. The studio's audio is saved where REAPER can open it, and
 * audio recorded or imported in REAPER comes into the studio.
 */
export class ReaperSync extends Emitter<ReaperSyncEvents> {
  private readonly timeline: ReaperTimeline;
  private readonly engine: AudioEngine;
  private readonly bridge: BridgeClient;
  private readonly grid: Grid;
  private readonly setTempo: (bpm: number) => void;
  private readonly onSource?: (id: string, buffer: AudioBuffer) => void;
  private readonly delay: number;
  private readonly unsubscribe: (() => void)[];
  private live = false;
  private projectName: string | undefined;
  /** REAPER's project as last received */
  private last: ReaperState | null = null;
  /** What was last sent, so the same project isn't sent twice */
  private sent = '';
  /** The file REAPER plays for each studio source, and back */
  private readonly files = new Map<string, string>();
  private readonly sources = new Map<string, string>();
  /** Sources being saved for REAPER, and files being read from it */
  private readonly saving = new Set<string>();
  private readonly fetching = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The last play state and position that came from REAPER */
  private remote: (ReaperTransport & { at: number }) | null = null;

  constructor(timeline: ReaperTimeline, engine: AudioEngine, bridge: BridgeClient, options: ReaperSyncOptions = {}) {
    super();
    this.timeline = timeline;
    this.engine = engine;
    this.bridge = bridge;
    this.grid = options.grid ?? engine.metronome.grid;
    this.setTempo = options.setTempo ?? ((bpm) => this.grid.set({ bpm }));
    this.onSource = options.onSource;
    this.delay = options.delay ?? 80;
    this.unsubscribe = [
      bridge.on('message', (message) => {
        switch (message.type) {
          case 'hello':
            return this.bridge.send({ type: 'reaper:enable', enabled: true });
          case 'reaper:status':
            return this.status(message.connected, message.project, message.started);
          case 'reaper:state':
            return this.receive(message.state);
          case 'reaper:transport':
            return this.transport(message);
          case 'reaper:saved':
            this.saving.delete(message.source);
            this.link(message.source, message.file);

            return this.schedule();
        }
      }),
      bridge.on('binary', ({ header, data }) => header.service === 'reaper' && header.kind === 'file' && void this.loadFile(String(header.file), data)),
      bridge.on('status', ({ status }) => status !== 'open' && this.status(false)),
      timeline.model.on('change', ({ final, label }) => final && label !== FROM_REAPER && this.schedule()),
      engine.mixer.on('change', ({ track }) => track !== null && this.schedule()),
      engine.on('play', ({ time }) => this.sendTransport(true, time)),
      engine.on('pause', ({ time }) => this.sendTransport(false, time)),
      engine.on('seek', ({ time }) => this.sendTransport(engine.isPlaying, time)),
    ];

    bridge.open();
    if (bridge.status === 'open') bridge.send({ type: 'reaper:enable', enabled: true });
  }

  /** Whether the script is running in REAPER. */
  get connected() {
    return this.live;
  }

  /** The name of the project open in REAPER. */
  get project() {
    return this.projectName;
  }

  /** Files on their way to or from REAPER. */
  get pending() {
    return this.saving.size + this.fetching.size;
  }

  /** Stop syncing; REAPER's project stays as it is. */
  destroy() {
    clearTimeout(this.timer);
    for (const off of this.unsubscribe) off();

    this.bridge.send({ type: 'reaper:enable', enabled: false });
    this.removeAllListeners();
  }

  private status(connected: boolean, project?: string, started = false) {
    const was = this.live;

    this.live = connected;
    this.projectName = connected ? project : undefined;

    // A fresh start on both sides: REAPER's tracks come in and the studio's go out
    if (connected && (!was || started)) {
      this.last = null;
      this.sent = '';
      this.schedule();
    }

    this.emit('change', { connected });
  }

  private link(source: string, file: string) {
    this.files.set(source, file);
    this.sources.set(file, source);
  }

  /** The studio source that plays a file of REAPER's, made up for files new to the studio. */
  private sourceOf = (file: string) => {
    const known = this.sources.get(file);
    if (known) return known;

    const source = `reaper:${file}`;

    this.link(source, file);

    return source;
  };

  private receive(next: ReaperState) {
    const { state, mixer, bpm } = applyReaperState(this.timeline.model.state, this.last, next, this.sourceOf);

    this.last = next;
    if (bpm !== undefined && Math.abs(bpm - this.grid.bpm) > 1e-3) this.setTempo(bpm);

    for (const [track, settings] of Object.entries(mixer)) this.engine.mixer.set(track, settings);
    if (state !== this.timeline.model.state) this.timeline.model.apply(FROM_REAPER, () => state);

    // Studio edits made meanwhile go out; what REAPER already has changes nothing there
    this.schedule();

    for (const clip of state.clips) {
      const file = this.files.get(clip.source);

      if (file && !this.engine.hasBuffer(clip.source) && !this.fetching.has(file)) {
        this.fetching.add(file);
        this.bridge.send({ type: 'reaper:file', file });
        this.emit('change', { connected: this.live });
      }
    }
  }

  private async loadFile(file: string, data: Uint8Array) {
    const source = this.sources.get(file);

    this.fetching.delete(file);
    if (!source) return;

    try {
      const buffer = await this.engine.context.decodeAudioData(data.slice().buffer);

      this.engine.setBuffer(source, buffer);
      this.timeline.setSource({ id: source, duration: buffer.duration });
      this.onSource?.(source, buffer);
    } catch {
      // A format the browser can't decode; the clip stays silent
    }

    this.emit('change', { connected: this.live });
  }

  private current() {
    const { model } = this.timeline;

    return reaperStateOf(model.state, this.engine.mixer.snapshot().tracks, this.files, { bpm: this.grid.bpm, meter: this.grid.meter });
  }

  /** Send the session soon, gathering edits that come close together. */
  private schedule() {
    if (!this.live) return;

    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(), this.delay);
  }

  private push() {
    if (!this.live) return;

    this.saveAudio();

    const state = this.current();
    const text = JSON.stringify(state);

    if (text === this.sent) return;

    this.sent = text;
    this.bridge.send({ type: 'reaper:state', state });
  }

  /** Save the audio of clips REAPER has no file for, so it can play them. */
  private saveAudio() {
    for (const clip of this.timeline.model.state.clips) {
      const { source } = clip;
      const buffer = this.engine.getBuffer(source);

      if (isNoteClip(clip) || this.files.has(source) || this.saving.has(source) || !buffer) continue;

      this.saving.add(source);
      this.bridge.sendBinary({ service: 'reaper', kind: 'audio', source, extension: 'wav' }, new Uint8Array(encodeWav(buffer, 24)));
    }
  }

  private transport(message: ReaperTransport) {
    const { engine } = this;

    this.remote = { playing: message.playing, time: message.time, at: performance.now() };

    if (message.playing && !engine.isPlaying) void engine.play(message.time);
    else if (!message.playing && engine.isPlaying) engine.pause();
    else if (Math.abs(engine.time - message.time) > SAME_TIME) engine.seek(message.time);
  }

  private sendTransport(playing: boolean, time: number) {
    const remote = this.remote;

    // The echo of a change that came from REAPER
    if (remote && remote.playing === playing && performance.now() - remote.at < 500 && Math.abs(remote.time - time) < SAME_TIME) return;
    if (this.live) this.bridge.send({ type: 'reaper:transport', playing, time });
  }
}
