import type { AudioEngine, BusInfo, ChannelSettings } from '@toneflix/studio-audio';
import { Emitter } from '@toneflix/studio-core';
import type { PluginRack } from '@toneflix/studio-plugins';
import { onDoubleTap, openMenu, resolveContainer, type ContainerTarget, type MenuItem, type StudioTimeline } from '@toneflix/studio-timeline';
import { faderToGain, formatDb, formatPan, gainToFader } from './fader.ts';
import { renderIcon, type IconSet } from './icons.ts';
import { createInserts, DEFAULT_INSERTS_LABELS, type InsertsLabels, type PluginChoice } from './inserts.ts';
import { createKnob } from './knob.ts';
import { createMeter } from './meter.ts';
import { createSends, DEFAULT_SENDS_LABELS, type SendsLabels } from './sends.ts';
import { injectControlStyles } from './styles.ts';

export interface MixerLabels {
  master: string;
  volume: string;
  pan: string;
  mute: string;
  solo: string;
  mixer: string;
  output: string;
  addBus: string;
  renameBus: string;
  removeBus: string;
  expand: string;
  collapse: string;
  close: string;
  /** Insert slot buttons and the plugin window */
  inserts: InsertsLabels;
  /** Send bars and their menus */
  sends: SendsLabels;
}

export interface MixerOptions {
  timeline: StudioTimeline;
  engine: AudioEngine;
  /** Icons for mute and solo; without them the buttons show M and S */
  icons?: Partial<IconSet>;
  labels?: Partial<Omit<MixerLabels, 'inserts' | 'sends'>> & { inserts?: Partial<InsertsLabels>; sends?: Partial<SendsLabels> };
  /** Top of the faders, as linear gain; 2 is +6 dB */
  maxVolume?: number;
  /** Start hidden, to be opened with `show()` or the toolbar's mixer button */
  hidden?: boolean;
  /**
   * Sit in the page flow under whatever comes before it, taking its own height.
   * By default it slides up over the bottom of its container, so opening it
   * leaves the layout alone.
   */
  docked?: boolean;
  /** Shows insert slots on every strip, for plugins hosted by this rack */
  plugins?: PluginRack;
  /** Plugins the add button offers */
  catalog?: PluginChoice[];
  /** Pick a plugin your own way instead of the built-in menu */
  pickPlugin?: (track: string | null) => Promise<PluginChoice | null>;
  /** Colours given to new buses in turn */
  busColors?: string[];
  /** Show buses, sends and outputs; on by default */
  buses?: boolean;
}

export interface MixerViewEvents extends Record<string, unknown> {
  toggle: { visible: boolean };
  /** The mixer grew to fill its container, or went back */
  expand: { expanded: boolean };
}

export const DEFAULT_MIXER_LABELS: MixerLabels = {
  master: 'Master',
  volume: 'Volume',
  pan: 'Pan',
  mute: 'Mute',
  solo: 'Solo',
  mixer: 'Mixer',
  output: 'Output',
  addBus: 'Add bus',
  renameBus: 'Rename',
  removeBus: 'Remove bus',
  expand: 'Fill the view',
  collapse: 'Back to the bottom',
  close: 'Close',
  inserts: DEFAULT_INSERTS_LABELS,
  sends: DEFAULT_SENDS_LABELS,
};

const BUS_COLORS = ['#8b7cf6', '#e0a03a', '#3fb7a5', '#d9668f', '#6f9fd8', '#9aa86a'];

/** dB marks beside each fader. */
const SCALE = [6, 0, -6, -12, -24, -48];

interface Strip {
  element: HTMLElement;
  key: string;
  show: (settings: ChannelSettings) => void;
  stop: () => void;
}

type StripKind = 'track' | 'bus' | 'master';

/**
 * A mixing desk view: a channel strip for every track and bus, with insert
 * plugins, sends, pan, mute, solo, a fader, a level meter and an output, and a
 * master strip at the end. Strips follow the timeline's tracks and the
 * engine's mixer both ways.
 */
export class StudioMixer extends Emitter<MixerViewEvents> {
  readonly root: HTMLDivElement;
  private readonly timeline: StudioTimeline;
  private readonly engine: AudioEngine;
  private readonly icons: Partial<IconSet>;
  private readonly labels: MixerLabels;
  private readonly maxVolume: number;
  private readonly plugins?: Pick<MixerOptions, 'plugins' | 'catalog' | 'pickPlugin'>;
  private readonly routing: boolean;
  private readonly busColors: string[];
  private readonly doc: Document;
  private readonly container: HTMLElement;
  private readonly lane: HTMLDivElement;
  private readonly trackLane: HTMLDivElement;
  private readonly busLane: HTMLDivElement;
  private readonly expandButton: HTMLButtonElement;
  private readonly strips = new Map<string, Strip>();
  private readonly busStrips = new Map<string, Strip>();
  private readonly master: Strip;
  private readonly unsubscribe: (() => void)[] = [];

  constructor(target: ContainerTarget, options: MixerOptions) {
    super();

    const container = resolveContainer(target);

    this.doc = container.ownerDocument;
    this.container = container;
    this.timeline = options.timeline;
    this.engine = options.engine;
    this.icons = options.icons ?? {};
    this.labels = {
      ...DEFAULT_MIXER_LABELS,
      ...options.labels,
      inserts: { ...DEFAULT_INSERTS_LABELS, ...options.labels?.inserts },
      sends: { ...DEFAULT_SENDS_LABELS, ...options.labels?.sends },
    };
    this.maxVolume = options.maxVolume ?? 2;
    this.plugins = options.plugins && { plugins: options.plugins, catalog: options.catalog, pickPlugin: options.pickPlugin };
    this.routing = options.buses ?? true;
    this.busColors = options.busColors ?? BUS_COLORS;
    this.root = this.doc.createElement('div');
    this.lane = this.doc.createElement('div');
    this.trackLane = this.doc.createElement('div');
    this.busLane = this.doc.createElement('div');
    this.root.className = 'tfs-mixer';
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Mixer');
    this.root.hidden = !!options.hidden;

    if (!options.docked) {
      this.root.classList.add('tfs-mixer--overlay');

      const view = this.doc.defaultView;

      if (view && view.getComputedStyle(container).position === 'static') container.style.position = 'relative';
    }

    this.lane.className = 'tfs-mixer-strips';
    this.trackLane.className = 'tfs-mixer-group';
    this.busLane.className = 'tfs-mixer-group tfs-mixer-group--buses';
    this.lane.append(this.trackLane, this.busLane);
    injectControlStyles(this.doc);

    const head = this.doc.createElement('div');
    const title = this.doc.createElement('span');
    const body = this.doc.createElement('div');
    const tool = (icon: 'add' | 'expand' | 'close', label: string, onClick: () => void, text?: string) => {
      const button = this.doc.createElement('button');

      button.type = 'button';
      button.className = 'tfs-mixer-tool';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.append(renderIcon(this.doc, icon, this.icons));
      if (text) button.append(text);
      button.addEventListener('click', onClick);

      return button;
    };

    head.className = 'tfs-mixer-head';
    title.className = 'tfs-mixer-title';
    title.textContent = this.labels.mixer;
    body.className = 'tfs-mixer-body';
    this.expandButton = tool('expand', this.labels.expand, () => this.setExpanded(!this.expanded));
    head.append(title);
    if (this.routing) head.append(tool('add', this.labels.addBus, () => this.newBus(), this.labels.addBus));
    head.append(this.expandButton, tool('close', this.labels.close, () => this.hide()));

    this.master = this.strip(null, this.labels.master, 'var(--tfs-mixer-master, #8d8d96)', 'master');
    this.master.element.classList.add('tfs-channel--master');
    body.append(this.lane, this.master.element);
    this.root.append(head, body);
    container.append(this.root);

    this.sync();
    this.syncBuses();
    this.unsubscribe.push(
      this.timeline.on('change', () => this.sync()),
      this.engine.mixer.on('change', ({ track }) => {
        const strip = track === null ? this.master : (this.strips.get(track) ?? this.busStrips.get(track));

        strip?.show(this.settingsOf(track));
      }),
      this.engine.mixer.on('buses', () => this.syncBuses()),
    );
  }

  /** Whether the mixer fills its container. */
  get expanded() {
    return this.root.classList.contains('tfs-mixer--expanded');
  }

  /** Fill the container, like a mixer window, or go back to the bottom. */
  setExpanded(expanded: boolean) {
    if (expanded === this.expanded) return;

    this.root.classList.toggle('tfs-mixer--expanded', expanded);
    this.expandButton.replaceChildren(renderIcon(this.doc, expanded ? 'collapse' : 'expand', this.icons));
    this.expandButton.title = expanded ? this.labels.collapse : this.labels.expand;
    this.expandButton.setAttribute('aria-label', this.expandButton.title);
    this.emit('expand', { expanded });
  }

  /** Add a bus with the next colour, and give it. */
  newBus(name?: string): BusInfo {
    const color = this.busColors[this.engine.mixer.buses.length % this.busColors.length];

    return this.engine.mixer.addBus({ ...(name && { name }), ...(color && { color }) });
  }

  get visible() {
    return !this.root.hidden;
  }

  show() {
    this.setVisible(true);
  }

  hide() {
    this.setVisible(false);
  }

  toggle() {
    this.setVisible(!this.visible);
  }

  destroy() {
    for (const off of this.unsubscribe) off();
    for (const strip of [...this.strips.values(), ...this.busStrips.values(), this.master]) strip.stop();

    this.strips.clear();
    this.busStrips.clear();
    this.root.remove();
  }

  private setVisible(visible: boolean) {
    if (visible === this.visible) return;

    this.root.hidden = !visible;
    this.emit('toggle', { visible });
  }

  private settingsOf(track: string | null) {
    return (track === null ? this.engine.mixer.master : this.engine.mixer.channel(track)).settings;
  }

  /** Add, remove, reorder and rename strips to match the timeline's tracks. */
  private sync() {
    const tracks = this.timeline.state.tracks;
    const seen = new Set<string>();

    tracks.forEach((track, index) => {
      const colour = this.timeline.colorOf(track);
      const key = `${track.name}|${colour}`;
      let strip = this.strips.get(track.id);

      seen.add(track.id);

      if (strip && strip.key !== key) {
        strip.stop();
        strip.element.remove();
        strip = undefined;
      }

      if (!strip) {
        strip = this.strip(track.id, track.name, colour, 'track');
        strip.key = key;
        this.strips.set(track.id, strip);
      }

      if (this.trackLane.children[index] !== strip.element) this.trackLane.insertBefore(strip.element, this.trackLane.children[index] ?? null);
    });

    for (const [id, strip] of this.strips) {
      if (seen.has(id)) continue;

      strip.stop();
      strip.element.remove();
      this.strips.delete(id);
    }
  }

  /** Add, remove, reorder and rename bus strips to match the mixer's buses, and refresh every strip's routes. */
  private syncBuses() {
    const buses = this.routing ? this.engine.mixer.buses : [];
    const seen = new Set<string>();

    buses.forEach((bus, index) => {
      const colour = this.busColor(bus);
      const key = `${bus.name}|${colour}`;
      let strip = this.busStrips.get(bus.id);

      seen.add(bus.id);

      if (strip && strip.key !== key) {
        strip.stop();
        strip.element.remove();
        strip = undefined;
      }

      if (!strip) {
        strip = this.strip(bus.id, bus.name, colour, 'bus');
        strip.key = key;
        this.busStrips.set(bus.id, strip);
      }

      if (this.busLane.children[index] !== strip.element) this.busLane.insertBefore(strip.element, this.busLane.children[index] ?? null);
    });

    for (const [id, strip] of this.busStrips) {
      if (seen.has(id)) continue;

      strip.stop();
      strip.element.remove();
      this.busStrips.delete(id);
    }

    this.busLane.hidden = !buses.length;

    for (const [id, strip] of [...this.strips, ...this.busStrips]) strip.show(this.settingsOf(id));
  }

  private busColor(bus: BusInfo) {
    return bus.color ?? 'var(--tfs-mixer-bus, #8d8d96)';
  }

  /** The menu of places a channel can play into. */
  private pickOutput(id: string, at: HTMLElement) {
    const { mixer } = this.engine;
    const current = mixer.channel(id).settings.output;
    const mark = (on: boolean, label: string) => `${on ? '✓ ' : ''}${label}`;
    const items: MenuItem[] = [
      { label: mark(!current, this.labels.master), onSelect: () => mixer.set(id, { output: undefined }) },
      ...mixer.destinations(id).map((bus) => ({ label: mark(current === bus.id, bus.name), onSelect: () => mixer.set(id, { output: bus.id }) })),
      { label: this.labels.sends.newBus, onSelect: () => mixer.set(id, { output: this.newBus().id }) },
    ];
    const box = at.getBoundingClientRect();

    openMenu(this.doc, { x: box.left, y: box.bottom + 2 }, items, this.labels.output);
  }

  /** Rename a bus in place, in its name bar. */
  private renameBus(id: string, title: HTMLElement) {
    const bus = this.engine.mixer.buses.find((other) => other.id === id);
    if (!bus) return;

    const input = this.doc.createElement('input');
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;

      done = true;
      input.remove();
      title.hidden = false;
      if (save && input.value.trim() && input.value.trim() !== bus.name) this.engine.mixer.updateBus(id, { name: input.value.trim() });
    };

    input.className = 'tfs-channel-rename';
    input.value = bus.name;
    input.setAttribute('aria-label', this.labels.renameBus);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    title.hidden = true;
    title.after(input);
    input.focus();
    input.select();
  }

  private strip(id: string | null, name: string, colour: string, kind: StripKind): Strip {
    const { doc, engine, labels } = this;
    const element = doc.createElement('div');
    const buttons = doc.createElement('div');
    const body = doc.createElement('div');
    const scale = doc.createElement('div');
    const fader = doc.createElement('input');
    const readout = doc.createElement('output');
    const title = doc.createElement('div');
    const set = (settings: Partial<ChannelSettings>) => engine.mixer.set(id, settings);
    const channel = () => (id === null ? engine.mixer.master : engine.mixer.channel(id));
    const meter = createMeter(doc, engine, channel, { vertical: true });

    const pan = createKnob(doc, {
      label: `${labels.pan} ${name}`,
      min: -1,
      max: 1,
      initial: 0,
      step: 0.01,
      format: formatPan,
      onInput: (value) => set({ pan: value }),
    });
    const toggle = (kind: 'mute' | 'solo') => {
      const button = doc.createElement('button');

      button.type = 'button';
      button.className = 'tfs-tool';
      button.dataset.tool = kind;
      button.title = labels[kind];
      button.setAttribute('aria-label', `${labels[kind]} ${name}`);
      if (this.icons[kind]) button.append(renderIcon(doc, kind, this.icons));
      else button.textContent = kind === 'mute' ? 'M' : 'S';
      button.addEventListener('click', () => set({ [kind]: !channel().settings[kind] }));
      buttons.append(button);

      return button;
    };

    const mute = toggle('mute');
    const solo = id === null ? null : toggle('solo');

    element.className = 'tfs-channel';
    element.style.setProperty('--clip', colour);
    buttons.className = 'tfs-channel-buttons';
    body.className = 'tfs-channel-body';
    scale.className = 'tfs-channel-scale';
    scale.setAttribute('aria-hidden', 'true');

    for (const db of SCALE) {
      const mark = doc.createElement('span');

      mark.textContent = db > 0 ? `+${db}` : String(db);
      mark.style.bottom = `${gainToFader(10 ** (db / 20), this.maxVolume) * 100}%`;
      scale.append(mark);
    }

    fader.type = 'range';
    fader.className = 'tfs-fader';
    fader.min = '0';
    fader.max = '1';
    fader.step = '0.001';
    fader.setAttribute('aria-label', `${labels.volume} ${name}`);
    fader.addEventListener('input', () => set({ volume: faderToGain(Number(fader.value), this.maxVolume) }));
    onDoubleTap(fader, () => set({ volume: 1 }));
    readout.className = 'tfs-channel-db';
    title.className = 'tfs-channel-name';
    title.textContent = name;
    title.title = name;
    pan.element.classList.add('tfs-channel-pan');
    body.append(scale, fader, meter.element);
    const inserts = this.plugins?.plugins
      ? createInserts(doc, this.plugins.plugins, id, { catalog: this.plugins.catalog, pick: this.plugins.pickPlugin, labels: labels.inserts, icons: this.icons, container: this.container })
      : null;
    const sends =
      this.routing && id !== null
        ? createSends(doc, engine.mixer, id, { labels: labels.sends, maxLevel: this.maxVolume, newBus: () => this.newBus(), colorOf: (bus) => this.busColor(bus) })
        : null;
    const spacer = this.routing && id === null ? doc.createElement('div') : null;
    const output = doc.createElement('button');

    if (spacer) {
      spacer.className = 'tfs-sends';
      spacer.setAttribute('aria-hidden', 'true');
    }

    output.type = 'button';
    output.className = 'tfs-channel-output';
    output.hidden = !this.routing;
    if (id === null) output.disabled = true;
    else output.addEventListener('click', () => this.pickOutput(id, output));

    if (kind === 'bus' && id !== null) {
      element.classList.add('tfs-channel--bus');
      title.setAttribute('role', 'button');
      title.tabIndex = 0;
      const busMenu = () => {
        const box = title.getBoundingClientRect();

        openMenu(doc, { x: box.left, y: box.top - 4 }, [
          { label: labels.renameBus, onSelect: () => this.renameBus(id, title) },
          { label: labels.removeBus, danger: true, onSelect: () => engine.mixer.removeBus(id) },
        ], name);
      };

      title.addEventListener('click', busMenu);
      title.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;

        e.preventDefault();
        busMenu();
      });
      onDoubleTap(title, () => this.renameBus(id, title));
    }

    element.dataset.kind = kind;
    element.append(...(inserts ? [inserts.element] : []), ...(sends ? [sends.element] : []), ...(spacer ? [spacer] : []), pan.element, buttons, body, readout, output, title);

    const show = (settings: ChannelSettings) => {
      if (id !== null) {
        const target = settings.output ? engine.mixer.buses.find((bus) => bus.id === settings.output) : null;

        output.textContent = target?.name ?? labels.master;
        output.title = `${labels.output}: ${output.textContent}`;
        output.setAttribute('aria-label', `${labels.output} ${name}: ${output.textContent}`);
        output.dataset.bus = String(!!target);
      }

      sends?.render();
      pan.set(settings.pan);
      mute.setAttribute('aria-pressed', String(settings.mute));
      solo?.setAttribute('aria-pressed', String(settings.solo));
      fader.value = String(gainToFader(settings.volume, this.maxVolume));
      fader.setAttribute('aria-valuetext', `${formatDb(settings.volume)} dB`);
      readout.textContent = formatDb(settings.volume);
    };

    show(channel().settings);

    return {
      element,
      key: '',
      show,
      stop: () => {
        meter.stop();
        inserts?.stop();
      },
    };
  }
}
