import { Emitter, uid } from '@toneflix/studio-core';

/** An effect in a channel's chain: one node, or a chain with its own ends. */
export type Effect = AudioNode | { input: AudioNode; output: AudioNode };

/** A copy of a channel's sound sent on to a bus, such as a reverb return. */
export interface Send {
  /** The bus it goes to */
  bus: string;
  /** Linear gain, 1 is unchanged */
  level: number;
  /** Taken before the fader and pan, so the channel's volume doesn't change it */
  pre?: boolean;
}

export interface ChannelSettings {
  /** Linear gain, 1 is unchanged */
  volume: number;
  /** -1 is left, 1 is right */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** The bus the channel plays into; the master when left out */
  output?: string;
  /** Copies sent on to buses */
  sends?: readonly Send[];
}

/** A channel with no clips of its own that other channels play or send into. */
export interface BusInfo {
  id: string;
  name: string;
  color?: string;
}

/** Everything the mixer keeps, to save with a project. */
export interface MixerSnapshot {
  master: ChannelSettings;
  tracks: Record<string, ChannelSettings>;
  buses: (BusInfo & { settings: ChannelSettings })[];
}

export type MixerRestore = {
  master?: Partial<ChannelSettings>;
  tracks?: Record<string, Partial<ChannelSettings>>;
  /** Replaces the buses; none when left out */
  buses?: readonly (BusInfo & { settings?: Partial<ChannelSettings> })[];
};

export const DEFAULT_CHANNEL: ChannelSettings = { volume: 1, pan: 0, mute: false, solo: false };

export const dbToGain = (db: number) => (db <= -96 ? 0 : 10 ** (db / 20));

export const gainToDb = (gain: number) => (gain <= 0 ? -Infinity : 20 * Math.log10(gain));

const ends = (effect: Effect) => ('input' in effect && 'output' in effect ? effect : { input: effect, output: effect });

/** Glide a parameter to a value so changes don't click. */
const glide = (param: AudioParam, value: number, context: BaseAudioContext) => {
  if (context.currentTime > 0) param.setTargetAtTime(value, context.currentTime, 0.015);
  else param.value = value;
};

/**
 * A strip on the mixer: input, effects, volume, pan, the track's automation,
 * then mute and solo. Sends tap the sound before the volume or after mute.
 */
export class Channel {
  readonly context: BaseAudioContext;
  readonly input: GainNode;
  readonly output: GainNode;
  /** Driven by the track's automation: a gain after the volume, and a pan after the pan */
  readonly automation: { volume: AudioParam; pan: AudioParam };
  private readonly preFader: GainNode;
  /** The pre-fader sound, silenced with the channel */
  private readonly preTap: GainNode;
  private readonly volumeNode: GainNode;
  private readonly panner: StereoPannerNode;
  private target: AudioNode | null = null;
  private readonly sendNodes = new Map<string, { gain: GainNode; pre: boolean; target: AudioNode }>();
  private readonly autoGain: GainNode;
  private readonly autoPan: StereoPannerNode;
  private chain: Effect[] = [];
  private current: ChannelSettings = { ...DEFAULT_CHANNEL };
  private silenced = false;
  private meter?: { splitter: ChannelSplitterNode; analysers: AnalyserNode[]; data: Float32Array<ArrayBuffer> };

  constructor(context: BaseAudioContext) {
    this.context = context;
    this.input = context.createGain();
    this.preFader = context.createGain();
    this.preTap = context.createGain();
    this.volumeNode = context.createGain();
    this.panner = context.createStereoPanner();
    this.autoGain = context.createGain();
    this.autoPan = context.createStereoPanner();
    this.output = context.createGain();
    this.automation = { volume: this.autoGain.gain, pan: this.autoPan.pan };
    this.preFader.connect(this.volumeNode);
    this.preFader.connect(this.preTap);
    this.volumeNode.connect(this.panner);
    this.panner.connect(this.autoGain);
    this.autoGain.connect(this.autoPan);
    this.autoPan.connect(this.output);
    this.wire();
  }

  get settings(): ChannelSettings {
    const { output, sends, ...settings } = this.current;

    return { ...settings, ...(output && { output }), ...(sends?.length && { sends: sends.map((send) => ({ ...send })) }) };
  }

  get effects() {
    return [...this.chain];
  }

  set(settings: Partial<ChannelSettings>) {
    this.current = { ...this.current, ...settings };
    glide(this.volumeNode.gain, Math.max(0, this.current.volume), this.context);
    glide(this.panner.pan, Math.min(1, Math.max(-1, this.current.pan)), this.context);
    this.applyAudible();
  }

  /** Play into a node, such as the master's or a bus's input. */
  route(target: AudioNode) {
    if (target === this.target) return;

    if (this.target) this.output.disconnect(this.target);
    this.output.connect(target);
    this.target = target;
  }

  /** Send copies to bus inputs, by bus id. Sends not listed are taken away. */
  setSends(sends: readonly (Send & { target: AudioNode })[]) {
    const kept = new Set(sends.map((send) => send.bus));

    for (const [bus, node] of this.sendNodes) {
      if (kept.has(bus)) continue;

      node.gain.disconnect();
      this.sendNodes.delete(bus);
    }

    for (const send of sends) {
      const pre = !!send.pre;
      let node = this.sendNodes.get(send.bus);

      if (node && (node.pre !== pre || node.target !== send.target)) {
        node.gain.disconnect();
        node = undefined;
      }

      if (!node) {
        const gain = this.context.createGain();

        gain.gain.value = Math.max(0, send.level);
        (pre ? this.preTap : this.output).connect(gain);
        gain.connect(send.target);
        node = { gain, pre, target: send.target };
        this.sendNodes.set(send.bus, node);
      }

      glide(node.gain.gain, Math.max(0, send.level), this.context);
    }
  }

  /** Replace the effects chain, first effect first. The nodes must belong to this channel's context. */
  setEffects(effects: Effect[]) {
    this.unwire();
    this.chain = [...effects];
    this.wire();
  }

  /**
   * Peak level of the left and right output right now, after volume, pan and mute,
   * as linear gain. Metering starts on the first call.
   */
  levels(): [number, number] {
    if (!this.meter) {
      const splitter = this.context.createChannelSplitter(2);
      const analysers = [0, 1].map((side) => {
        const analyser = this.context.createAnalyser();

        analyser.fftSize = 1024;
        splitter.connect(analyser, side);

        return analyser;
      });

      this.output.connect(splitter);
      this.meter = { splitter, analysers, data: new Float32Array(1024) };
    }

    const { analysers, data } = this.meter;
    const peak = (analyser: AnalyserNode) => {
      analyser.getFloatTimeDomainData(data);

      let max = 0;

      for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]!));

      return max;
    };

    return [peak(analysers[0]!), peak(analysers[1]!)];
  }

  /** Silenced by another channel's solo. */
  setSilenced(silenced: boolean) {
    this.silenced = silenced;
    this.applyAudible();
  }

  destroy() {
    this.meter?.splitter.disconnect();
    this.unwire();
    for (const node of this.sendNodes.values()) node.gain.disconnect();
    this.sendNodes.clear();
    this.input.disconnect();
    this.preFader.disconnect();
    this.preTap.disconnect();
    this.volumeNode.disconnect();
    this.panner.disconnect();
    this.autoGain.disconnect();
    this.autoPan.disconnect();
    this.output.disconnect();
  }

  private applyAudible() {
    const gain = this.current.mute || this.silenced ? 0 : 1;

    glide(this.output.gain, gain, this.context);
    glide(this.preTap.gain, gain, this.context);
  }

  private wire() {
    let tail: AudioNode = this.input;

    for (const effect of this.chain) {
      const { input, output } = ends(effect);

      tail.connect(input);
      tail = output;
    }

    tail.connect(this.preFader);
  }

  private unwire() {
    this.input.disconnect();
    for (const effect of this.chain) ends(effect).output.disconnect();
  }
}

export interface MixerEvents extends Record<string, unknown> {
  /** A channel's settings changed; `track` is a track or bus id, or null for the master */
  change: { track: string | null; settings: ChannelSettings };
  /** A bus was added, renamed or taken away */
  buses: { buses: readonly BusInfo[]; removed: readonly string[] };
}

/**
 * One channel per track, and buses that tracks play or send into, all summed
 * into a master channel. Buses share the track ids' namespace, so `channel(id)`
 * and `set(id, …)` take either.
 */
export class Mixer extends Emitter<MixerEvents> {
  readonly context: BaseAudioContext;
  readonly master: Channel;
  private readonly channels = new Map<string, Channel>();
  private readonly busChannels = new Map<string, Channel>();
  private busList: BusInfo[] = [];

  constructor(context: BaseAudioContext, destination: AudioNode = context.destination) {
    super();
    this.context = context;
    this.master = new Channel(context);
    this.master.output.connect(destination);
  }

  /** The buses, in mixer order. */
  get buses(): readonly BusInfo[] {
    return this.busList.map((bus) => ({ ...bus }));
  }

  isBus(id: string) {
    return this.busChannels.has(id);
  }

  /** The channel of a bus, or of a track, made on first use. */
  channel(track: string) {
    const bus = this.busChannels.get(track);
    if (bus) return bus;

    let channel = this.channels.get(track);

    if (!channel) {
      channel = new Channel(this.context);
      channel.route(this.master.input);
      this.channels.set(track, channel);
      this.applySolo();
    }

    return channel;
  }

  /** Add a bus, after the others, playing into the master. */
  addBus(info: Partial<BusInfo> = {}): BusInfo {
    const bus: BusInfo = { id: info.id ?? uid('bus'), name: info.name ?? this.nextBusName(), ...(info.color && { color: info.color }) };

    if (this.busChannels.has(bus.id) || this.channels.has(bus.id)) throw new Error(`Channel ${bus.id} already exists`);

    const channel = new Channel(this.context);

    channel.route(this.master.input);
    this.busChannels.set(bus.id, channel);
    this.busList.push(bus);
    this.applySolo();
    this.emit('buses', { buses: this.buses, removed: [] });

    return { ...bus };
  }

  /** Rename or recolour a bus. */
  updateBus(id: string, info: Partial<Omit<BusInfo, 'id'>>) {
    const index = this.busList.findIndex((bus) => bus.id === id);
    if (index < 0) return;

    this.busList[index] = { ...this.busList[index]!, ...info, id };
    this.emit('buses', { buses: this.buses, removed: [] });
  }

  /** Move a bus to another place among the buses. */
  moveBus(id: string, index: number) {
    const from = this.busList.findIndex((bus) => bus.id === id);
    if (from < 0) return;

    const [bus] = this.busList.splice(from, 1);

    this.busList.splice(Math.max(0, Math.min(this.busList.length, index)), 0, bus!);
    this.emit('buses', { buses: this.buses, removed: [] });
  }

  /** Take a bus away. Channels that played into it play into the master, and sends to it go. */
  removeBus(id: string) {
    const channel = this.busChannels.get(id);
    if (!channel) return;

    for (const [other, settings] of this.allSettings()) {
      if (settings.output !== id && !settings.sends?.some((send) => send.bus === id)) continue;

      this.set(other, {
        output: settings.output === id ? undefined : settings.output,
        sends: settings.sends?.filter((send) => send.bus !== id),
      });
    }

    channel.destroy();
    this.busChannels.delete(id);
    this.busList = this.busList.filter((bus) => bus.id !== id);
    this.applySolo();
    this.emit('buses', { buses: this.buses, removed: [id] });
  }

  /**
   * Whether a channel can play or send into a bus: it must be a bus, not the
   * channel itself, and not lead back to it through other routes.
   */
  canRoute(from: string, to: string) {
    if (from === to || !this.busChannels.has(to)) return false;

    return !this.reaches(to, from);
  }

  /** The buses a channel can play or send into. */
  destinations(from: string): readonly BusInfo[] {
    return this.buses.filter((bus) => this.canRoute(from, bus.id));
  }

  /**
   * Change a track's or a bus's settings, or the master's with `null`. Outputs
   * and sends to buses that don't exist, or that would loop back, are dropped.
   */
  set(track: string | null, settings: Partial<ChannelSettings>) {
    const channel = track === null ? this.master : this.channel(track);
    const routing = track !== null && ('output' in settings || 'sends' in settings);
    const next = { ...settings };

    if (track === null) {
      delete next.output;
      delete next.sends;
    } else if (routing) this.sanitize(track, next);

    channel.set(next);
    if (routing) this.applyRouting(track!);
    if ('solo' in settings || routing) this.applySolo();
    this.emit('change', { track, settings: channel.settings });
  }

  /** Drop the channels of tracks that are gone. Buses stay. */
  sync(tracks: readonly { id: string }[]) {
    const ids = new Set(tracks.map((track) => track.id));

    for (const [id, channel] of this.channels) {
      if (ids.has(id)) continue;

      channel.destroy();
      this.channels.delete(id);
    }

    this.applySolo();
  }

  /** Every channel's settings and the buses, to save with a project. */
  snapshot(): MixerSnapshot {
    const tracks: Record<string, ChannelSettings> = {};

    for (const [id, channel] of this.channels) tracks[id] = channel.settings;

    return {
      master: this.master.settings,
      tracks,
      buses: this.busList.map((bus) => ({ ...bus, settings: this.busChannels.get(bus.id)!.settings })),
    };
  }

  /** Bring back settings and buses from `snapshot()`. */
  restore(snapshot: MixerRestore) {
    const buses = snapshot.buses ?? [];
    const keep = new Set(buses.map((bus) => bus.id));

    for (const bus of this.buses) if (!keep.has(bus.id)) this.removeBus(bus.id);

    const infos = buses.map((bus): BusInfo => ({ id: bus.id, name: bus.name, ...(bus.color && { color: bus.color }) }));

    for (const bus of infos) {
      if (this.busChannels.has(bus.id)) this.updateBus(bus.id, bus);
      else this.addBus(bus);
    }

    if (infos.length) {
      this.busList = infos;
      this.emit('buses', { buses: this.buses, removed: [] });
    }

    const entries: [string | null, Partial<ChannelSettings>][] = [
      [null, snapshot.master ?? {}],
      ...buses.map((bus): [string, Partial<ChannelSettings>] => [bus.id, bus.settings ?? {}]),
      ...Object.entries(snapshot.tracks ?? {}),
    ];

    // Settings first, then routes, so routes can point at any bus
    for (const [id, settings] of entries) {
      const plain = { ...settings };

      delete plain.output;
      delete plain.sends;
      this.set(id, plain);
    }

    for (const [id, settings] of entries) if (id !== null) this.set(id, { output: settings.output, sends: settings.sends ?? [] });

    this.applySolo();
  }

  destroy() {
    for (const channel of [...this.channels.values(), ...this.busChannels.values()]) channel.destroy();

    this.channels.clear();
    this.busChannels.clear();
    this.busList = [];
    this.master.destroy();
    this.removeAllListeners();
  }

  private *allSettings(): Generator<[string, ChannelSettings]> {
    for (const [id, channel] of this.channels) yield [id, channel.settings];
    for (const [id, channel] of this.busChannels) yield [id, channel.settings];
  }

  private nextBusName() {
    const names = new Set(this.busList.map((bus) => bus.name));
    let n = this.busList.length + 1;

    while (names.has(`Bus ${n}`)) n++;

    return `Bus ${n}`;
  }

  /** Where a channel's sound goes: its output and the buses it sends to. */
  private routesOf(id: string, override?: Partial<ChannelSettings>) {
    const settings = override ?? this.busChannels.get(id)?.settings ?? this.channels.get(id)?.settings;
    const routes = settings?.sends?.map((send) => send.bus) ?? [];

    if (settings?.output) routes.push(settings.output);

    return routes;
  }

  /** Whether sound from one channel ends up in another through outputs and sends. */
  private reaches(from: string, to: string, seen = new Set<string>()): boolean {
    if (from === to) return true;
    if (seen.has(from)) return false;

    seen.add(from);

    return this.routesOf(from).some((next) => this.reaches(next, to, seen));
  }

  /** Keep only outputs and sends that go to a bus without looping back. */
  private sanitize(id: string, settings: Partial<ChannelSettings>) {
    if ('output' in settings && settings.output !== undefined && !this.canRoute(id, settings.output)) settings.output = undefined;

    if ('sends' in settings) {
      const seen = new Set<string>();

      settings.sends = (settings.sends ?? [])
        .filter((send) => {
          const ok = !seen.has(send.bus) && this.canRoute(id, send.bus);

          seen.add(send.bus);

          return ok;
        })
        .map((send) => ({ bus: send.bus, level: Math.max(0, send.level), ...(send.pre && { pre: true }) }));
    }
  }

  private applyRouting(id: string) {
    const channel = this.channel(id);
    const { output, sends = [] } = channel.settings;
    const input = (bus: string) => this.busChannels.get(bus)!.input;

    channel.route(output ? input(output) : this.master.input);
    channel.setSends(sends.map((send) => ({ ...send, target: input(send.bus) })));
  }

  /**
   * With anything soloed, keep heard what is soloed, what plays into it and
   * what it plays into; silence the rest.
   */
  private applySolo() {
    const all = [...this.channels.keys(), ...this.busChannels.keys()];
    const soloed = all.filter((id) => this.channel(id).settings.solo);

    for (const id of all) {
      const heard = !soloed.length || soloed.some((solo) => this.reaches(id, solo) || this.reaches(solo, id));

      this.channel(id).setSilenced(!heard);
    }
  }
}
