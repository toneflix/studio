import { encodeWav, type AudioEngine } from '@toneflix/studio-audio';
import { DEFAULT_APP, exportMidi, exportStems, importMidi, openProject, saveProject, type AppIdentity, type OpenedProject, type ProjectFormat } from '@toneflix/studio-exchange';
import type { SnapTo } from '@toneflix/studio-core';
import type { PluginRack } from '@toneflix/studio-plugins';
import type { StudioSync } from '@toneflix/studio-sync';
import type { NoteRecorder, Recorder } from '@toneflix/studio-recorder';
import { openMenu, resolveContainer, type ContainerTarget, type MenuItem, type StudioTimeline } from '@toneflix/studio-timeline';
import { createDisplay } from './display.ts';
import { renderIcon, type Icon, type IconName, type IconSet } from './icons.ts';
import { createInfoDialog, sessionInfo, type InfoRow } from './info.ts';
import { createMeter } from './meter.ts';
import type { StudioBrowser } from './browser.ts';
import type { StudioKeys } from './keys.ts';
import type { StudioMixer } from './mixer-view.ts';
import { injectControlStyles } from './styles.ts';
import { createSyncDialog, type SyncLabels } from './sync-dialog.ts';

/** A toolbar button, the File menu, the snap picker, the transport display, the output meter, or `'|'` for a divider. */
export type ToolbarItem = Exclude<IconName, 'pause' | 'mute' | 'solo' | 'save' | 'close' | 'chevron' | 'plugin' | 'add' | 'expand' | 'collapse'> | 'file' | 'display' | 'meter' | '|';

export type ToolbarLabels = Record<Exclude<ToolbarItem, '|'> | 'pause' | 'tempo' | 'timeSignature' | 'save' | 'close' | 'appProject' | 'reaperProject' | 'dawProject' | 'importMidi' | 'exportMidi' | 'exportStems', string>;

/** What hooks and custom actions get to work with. */
export interface ToolbarContext {
  timeline: StudioTimeline;
  engine?: AudioEngine;
  recorder?: Recorder;
  toolbar: StudioToolbar;
  /** Render the mix as a WAV file; needs an engine */
  mix: () => Promise<Blob>;
  /** Download the mix, as the export button does without `onSave` */
  download: () => Promise<void>;
}

/** A button an app adds to the toolbar. */
export interface ToolbarAction {
  /** Names the button: its `data-tool`, and where `items` can place it */
  id: string;
  /** Tooltip and screen reader name */
  label: string;
  icon: Icon;
  onClick: (context: ToolbarContext) => void | Promise<void>;
  /** Put it just before or after a built-in item or another action; it goes at the end otherwise */
  before?: string;
  after?: string;
  /** Show it as switched on, read on every refresh */
  pressed?: (context: ToolbarContext) => boolean;
  /** Grey it out, read on every refresh */
  disabled?: (context: ToolbarContext) => boolean;
}

export interface ToolbarOptions {
  timeline: StudioTimeline;
  /** Needed for play, stop, loop, metronome and export; they are left out without it */
  engine?: AudioEngine;
  /** Built-in items and action ids, in order */
  items?: (ToolbarItem | (string & {}))[];
  /** Replace any of the icons */
  icons?: Partial<IconSet>;
  /** Button names, shown as tooltips and read by screen readers */
  labels?: Partial<ToolbarLabels>;
  /** File name of an exported mix */
  exportName?: string;
  /** Your own buttons; `addAction()` adds more later */
  actions?: ToolbarAction[];
  /**
   * Turns the export button into Save and calls this instead of downloading,
   * for example to upload the mix or store the project. The button waits while it runs.
   */
  onSave?: (context: ToolbarContext) => void | Promise<void>;
  /** Records onto the armed track; the record button is left out without it or `notes` */
  recorder?: Recorder;
  /** Records notes played on the keys when the armed track is an instrument track */
  notes?: NoteRecorder;
  /** Keys for the `keys` item to show and hide, and to show when recording notes */
  keys?: StudioKeys;
  /** Plugins to include when exporting the mix */
  plugins?: PluginRack;
  /** A mixer view for the mixer button to show and hide; the button is left out without one */
  mixer?: StudioMixer;
  /** A browser for the browser button to show and hide; the button is left out without one */
  browser?: StudioBrowser;
  /** Sync with other music software and gear, set up from the sync button's dialog; the button is left out without it */
  sync?: StudioSync;
  /** Text of the sync dialog */
  syncLabels?: Partial<SyncLabels>;
  /** Rows for the info dialog; gets the default rows to extend or replace */
  info?: (rows: InfoRow[], context: ToolbarContext) => InfoRow[];
  /** The app saving projects: names its own project format, and is written into every project */
  app?: AppIdentity;
  /** Formats the save project button offers; with more than one it asks which */
  projectFormats?: ProjectFormat[];
  /** Name of a saved project, without the extension */
  projectName?: string;
  /** Gets each source's audio after a project opens, for example to draw its waveform */
  onProjectSource?: (id: string, buffer: AudioBuffer) => void;
  /** Called after a project opens, with its format and the audio files it could not find */
  onProjectOpen?: (result: OpenedProject) => void;
  /**
   * On narrow screens, keep only some items on the bar and move the rest into
   * a More menu. `true` uses the defaults. The `more` item places its button;
   * it goes last without one.
   */
  compact?: CompactToolbar | boolean;
}

export interface CompactToolbar {
  /** Screen width, in CSS pixels, below which the toolbar turns compact; 640 when left out */
  width?: number;
  /** Items and action ids that stay on the bar; the file menu, browser, play, stop and record when left out */
  keep?: readonly string[];
}

/** What a compact toolbar keeps on the bar unless told otherwise. */
export const COMPACT_KEEP: readonly string[] = ['file', 'browser', 'play', 'stop', 'record'];

export const DEFAULT_TOOLBAR: ToolbarItem[] = [
  'file',
  'browser',
  '|',
  'play',
  'stop',
  'record',
  'loop',
  'metronome',
  '|',
  'display',
  '|',
  'split',
  'duplicate',
  'delete',
  '|',
  'undo',
  'redo',
  '|',
  'zoomOut',
  'fit',
  'zoomIn',
  '|',
  'snap',
  '|',
  'mixer',
  'sync',
  'meter',
  'info',
];

export const DEFAULT_LABELS: ToolbarLabels = {
  play: 'Play (Space)',
  pause: 'Pause (Space)',
  stop: 'Stop',
  record: 'Record onto the armed track',
  loop: 'Loop the selected range',
  metronome: 'Metronome',
  split: 'Split the selection at the playhead, or a range at its edges (S)',
  duplicate: 'Duplicate (Ctrl+D)',
  delete: 'Delete (Del)',
  undo: 'Undo (Ctrl+Z)',
  redo: 'Redo (Ctrl+Shift+Z)',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit to view',
  snap: 'Snap',
  export: 'Export mix (WAV)',
  display: 'Playhead position',
  tempo: 'Tempo',
  timeSignature: 'Time signature',
  meter: 'Output level',
  info: 'Session info',
  more: 'More',
  mixer: 'Mixer',
  keys: 'Keys',
  browser: 'Browser: sounds and plugins',
  sync: 'Sync with other apps and gear',
  file: 'File',
  saveProject: 'Save project',
  openProject: 'Open project…',
  appProject: 'Save as {app} project (.{ext})',
  reaperProject: 'Save as REAPER project (.zip), without plugins',
  dawProject: 'Save as DAWproject for Bitwig, Studio One or Cubase (.dawproject), without plugins',
  importMidi: 'Import MIDI…',
  exportMidi: 'Export MIDI (.mid)',
  exportStems: 'Export stems for any DAW (.zip)',
  save: 'Save',
  close: 'Close',
};

const AUDIO: ToolbarItem[] = ['play', 'stop', 'record', 'loop', 'metronome', 'export', 'meter', 'saveProject', 'openProject', 'file'];
const SNAPS: [SnapTo, string][] = [
  ['off', 'Off'],
  ['bar', 'Bar'],
  ['beat', 'Beat'],
  ['1/8', '1/8'],
  ['1/16', '1/16'],
  ['1/32', '1/32'],
];

/** Transport and editing buttons for a timeline, drawn as icons. */
export class StudioToolbar {
  readonly root: HTMLDivElement;
  private readonly timeline: StudioTimeline;
  private readonly engine?: AudioEngine;
  private readonly icons: Partial<IconSet>;
  private readonly labels: ToolbarLabels;
  private readonly exportName: string;
  private readonly doc: Document;
  private readonly buttons = new Map<ToolbarItem, HTMLButtonElement>();
  private readonly placed = new Map<string, HTMLElement>();
  private readonly actions = new Map<string, { action: ToolbarAction; button: HTMLButtonElement }>();
  private readonly unsubscribe: (() => void)[] = [];
  private readonly onSave?: ToolbarOptions['onSave'];
  private readonly project: Pick<ToolbarOptions, 'projectName' | 'onProjectSource' | 'onProjectOpen'> & { app: AppIdentity; formats: ProjectFormat[] };
  private readonly infoRows?: ToolbarOptions['info'];
  private readonly mixer?: StudioMixer;
  private readonly browser?: StudioBrowser;
  private readonly sync?: StudioSync;
  private readonly syncLabels?: Partial<SyncLabels>;
  private syncDialog?: ReturnType<typeof createSyncDialog>;
  private readonly plugins?: PluginRack;
  private readonly recorder?: Recorder;
  private readonly notes?: NoteRecorder;
  private readonly keys?: StudioKeys;
  private infoDialog?: ReturnType<typeof createInfoDialog>;
  private readonly compact?: Required<CompactToolbar>;
  private moreButton?: HTMLButtonElement;
  private isCompact = false;

  constructor(target: ContainerTarget, options: ToolbarOptions) {
    const container = resolveContainer(target);

    this.doc = container.ownerDocument;
    this.timeline = options.timeline;
    this.engine = options.engine;
    this.icons = options.icons ?? {};
    this.labels = { ...DEFAULT_LABELS, ...options.labels };
    this.exportName = options.exportName ?? 'mix.wav';
    this.onSave = options.onSave;
    this.project = {
      app: options.app ?? DEFAULT_APP,
      formats: options.projectFormats?.length ? options.projectFormats : ['app', 'reaper', 'dawproject'],
      projectName: options.projectName,
      onProjectSource: options.onProjectSource,
      onProjectOpen: options.onProjectOpen,
    };
    this.infoRows = options.info;
    this.mixer = options.mixer;
    this.browser = options.browser;
    this.sync = options.sync;
    this.syncLabels = options.syncLabels;
    this.plugins = options.plugins;
    this.recorder = options.engine ? options.recorder : undefined;
    this.notes = options.engine ? options.notes : undefined;
    this.keys = options.keys;
    this.root = this.doc.createElement('div');
    this.root.className = 'tfs-toolbar';
    this.root.setAttribute('role', 'toolbar');
    injectControlStyles(this.doc);

    const actions = new Map((options.actions ?? []).map((action) => [action.id, action]));
    const items = (options.items ?? DEFAULT_TOOLBAR).filter(
      (item) =>
        actions.has(item) ||
        (item === 'mixer' ? !!this.mixer : item === 'keys' ? !!this.keys : item === 'browser' ? !!this.browser : item === 'sync' ? !!this.sync : item === 'record' ? !!(this.recorder || this.notes) : this.engine || !AUDIO.includes(item as ToolbarItem) || ((item === 'export' || item === 'file') && this.onSave)),
    );

    for (const [i, item] of items.entries()) {
      const action = actions.get(item);

      if (action) {
        actions.delete(item);
        this.root.append(this.actionButton(action));
      } else if (item === '|') {
        if (i > 0 && items[i - 1] !== '|' && i < items.length - 1) this.root.append(this.divider());
      } else if (item === 'snap') this.place(item, this.snapPicker());
      else if (item === 'display') this.place(item, this.display());
      else if (item === 'meter') this.place(item, this.outputMeter());
      else if (item === 'file') this.place(item, this.fileButton());
      else if (item === 'more') {
        if (options.compact) this.root.append(this.more());
      } else this.place(item, this.button(item as Exclude<ToolbarItem, '|' | 'snap' | 'display' | 'meter' | 'file' | 'more'>));
    }

    if (options.compact) {
      const compact = options.compact === true ? {} : options.compact;

      this.compact = { width: compact.width ?? 640, keep: compact.keep ?? COMPACT_KEEP };
      if (!this.moreButton) this.root.append(this.more());
    }

    for (const action of actions.values()) this.addAction(action);

    container.append(this.root);
    this.listen();
    this.refresh();
    this.watchWidth();
  }

  /** Whether the toolbar shows only its kept items, with the rest in the More menu. */
  get compacted() {
    return this.isCompact;
  }

  /** What hooks and actions are given. */
  get context(): ToolbarContext {
    return {
      timeline: this.timeline,
      engine: this.engine,
      recorder: this.recorder,
      toolbar: this,
      mix: () => this.mix(),
      download: () => this.download(),
    };
  }

  /**
   * Add a button. It goes before or after the item its `before` or `after`
   * names, or at the end. Returns a function that removes it.
   */
  addAction(action: ToolbarAction) {
    this.removeAction(action.id);

    const button = this.actionButton(action);
    const anchor = this.placed.get(action.before ?? action.after ?? '');

    if (anchor && action.before) anchor.before(button);
    else if (anchor) anchor.after(button);
    else if (this.moreButton?.parentNode === this.root && this.moreButton === this.root.lastElementChild) this.moreButton.before(button);
    else this.root.append(button);

    this.layout();
    this.refresh();

    return () => this.removeAction(action.id);
  }

  removeAction(id: string) {
    const added = this.actions.get(id);
    if (!added) return;

    added.button.remove();
    this.actions.delete(id);
    this.placed.delete(id);
  }

  /** Open the info dialog. */
  showInfo() {
    this.infoDialog ??= createInfoDialog(this.doc, this.timeline, this.engine, {
      title: this.labels.info,
      closeLabel: this.labels.close,
      icons: this.icons,
      rows: () => {
        const rows = sessionInfo(this.timeline);

        return this.infoRows ? this.infoRows(rows, this.context) : rows;
      },
    });
    this.infoDialog.open();
  }

  /** Open the sync dialog; needs the `sync` option. */
  showSync() {
    if (!this.sync) return;

    this.syncDialog ??= createSyncDialog(this.doc, this.sync, { labels: { close: this.labels.close, ...this.syncLabels }, icons: this.icons });
    this.syncDialog.open();
  }

  /** Bring button states up to date; called on its own after timeline and engine events. */
  refresh() {
    const { timeline, engine } = this;
    const set = (item: ToolbarItem, update: (button: HTMLButtonElement) => void) => {
      const button = this.buttons.get(item);
      if (button) update(button);
    };

    set('undo', (b) => (b.disabled = !timeline.history.canUndo));
    set('redo', (b) => (b.disabled = !timeline.history.canRedo));
    set('duplicate', (b) => (b.disabled = !timeline.selection.length));
    set('delete', (b) => (b.disabled = !timeline.selection.length));
    set('split', (b) => (b.disabled = !timeline.canSplit));
    set('mixer', (b) => b.setAttribute('aria-pressed', String(!!this.mixer?.visible)));
    set('browser', (b) => b.setAttribute('aria-pressed', String(!!this.browser?.visible)));
    set('keys', (b) => b.setAttribute('aria-pressed', String(!!this.keys?.visible)));
    set('sync', (b) => b.setAttribute('aria-pressed', String(!!this.sync?.active)));
    set('record', (b) => {
      b.setAttribute('aria-pressed', String(!!this.recorder?.isRecording || !!this.notes?.isRecording));
      b.disabled = !timeline.state.tracks.length;
    });

    for (const { action, button } of this.actions.values()) {
      const context = this.context;

      if (action.pressed) button.setAttribute('aria-pressed', String(action.pressed(context)));
      if (action.disabled && button.getAttribute('aria-busy') !== 'true') button.disabled = action.disabled(context);
    }

    this.infoDialog?.update();

    if (!engine) return;

    set('play', (b) => {
      const name = engine.isPlaying ? 'pause' : 'play';

      if (b.dataset.icon !== name) this.setIcon(b, name, this.labels[name]);
    });
    set('loop', (b) => b.setAttribute('aria-pressed', String(!!engine.loop)));
    set('metronome', (b) => b.setAttribute('aria-pressed', String(engine.metronome.enabled)));
  }

  destroy() {
    for (const off of this.unsubscribe) off();

    this.infoDialog?.destroy();
    this.syncDialog?.destroy();
    this.root.remove();
  }

  private run(item: ToolbarItem) {
    const { timeline, engine } = this;

    switch (item) {
      case 'play':
        engine?.toggle();
        break;
      case 'stop':
        engine?.stop();
        break;
      case 'record':
        void this.record();
        break;
      case 'loop':
        engine?.setLoop(engine.loop ? null : this.loopRange());
        break;
      case 'metronome':
        if (engine) engine.metronome.enabled = !engine.metronome.enabled;
        break;
      case 'split':
        timeline.split();
        break;
      case 'duplicate':
        timeline.duplicateSelected();
        break;
      case 'delete':
        timeline.deleteSelected();
        break;
      case 'undo':
        timeline.undo();
        break;
      case 'redo':
        timeline.redo();
        break;
      case 'zoomIn':
        timeline.setZoom(timeline.pxPerSecond * 1.5);
        break;
      case 'zoomOut':
        timeline.setZoom(timeline.pxPerSecond / 1.5);
        break;
      case 'fit':
        timeline.fit();
        break;
      case 'export':
        void this.busy(this.buttons.get('export'), () => (this.onSave ? this.onSave(this.context) : this.download()));
        break;
      case 'saveProject':
        this.pickFormat();
        break;
      case 'openProject':
        this.openProject(this.buttons.get('openProject'));
        break;
      case 'info':
        this.showInfo();
        break;
      case 'mixer':
        this.mixer?.toggle();
        break;
      case 'browser':
        this.browser?.toggle();
        break;
      case 'keys':
        this.keys?.toggle();
        break;
      case 'sync':
        this.showSync();
        break;
    }

    this.refresh();
  }

  /**
   * Stop recording, or record onto the armed track, arming the selected clip's track
   * or the first one if none is. An instrument track records the notes played on the keys.
   */
  private async record() {
    const { recorder, notes } = this;
    if (recorder?.isRecording) return void recorder.stop();
    if (notes?.isRecording) return void notes.stop();

    const state = this.timeline.state;
    const selected = state.clips.find((clip) => this.timeline.selection.includes(clip.id));
    const fallback = recorder ? state.tracks[0] : state.tracks.find((track) => track.instrument);

    if (recorder && !recorder.armed) recorder.arm(selected?.track ?? fallback?.id ?? null);

    const track = recorder ? recorder.armed : (selected?.track ?? fallback?.id ?? null);
    if (!track) return;

    if (notes && state.tracks.find((t) => t.id === track)?.instrument) {
      this.keys?.show();
      await notes.start(track);
    } else if (recorder) {
      // Failures reach the app through the recorder's error event
      await recorder.start().catch(() => undefined);
    }
  }

  /** The selected range, or four bars from the bar under the playhead. */
  private loopRange() {
    const range = this.timeline.range;
    if (range) return { start: range.start, end: range.end };

    const grid = this.timeline.grid;
    const { bar } = grid.position(this.timeline.time);

    return { start: grid.barTime(bar), end: grid.barTime(bar + 4) };
  }

  private async mix() {
    if (!this.engine) throw new Error('Rendering a mix needs an engine');

    const audio = await this.engine.render({ effects: this.plugins?.renderEffects });

    return new Blob([encodeWav(audio)], { type: 'audio/wav' });
  }

  /** Ask which format to save in when there is a choice, then save. */
  private pickFormat() {
    const button = this.buttons.get('saveProject');
    const formats = this.project.formats;

    if (formats.length === 1 || !button) return void this.busy(button, () => this.saveProject(formats[0]!));

    const box = this.anchor(button).getBoundingClientRect();

    openMenu(this.doc, { x: box.left, y: box.bottom + 4 }, this.saveItems(button), this.labels.saveProject);
  }

  /** A menu item to save in each format the toolbar offers. */
  private saveItems(button: HTMLButtonElement | undefined) {
    const { formats, app } = this.project;
    const label = (format: ProjectFormat) =>
      format === 'app'
        ? this.labels.appProject.replace('{app}', app.name).replace('{ext}', app.extension ?? DEFAULT_APP.extension)
        : format === 'dawproject'
          ? this.labels.dawProject
          : this.labels.reaperProject;

    return formats.map((format) => ({ label: label(format), onSelect: () => void this.busy(button, () => this.saveProject(format)) }));
  }

  /** The File button, which opens a menu to open and save projects and export the mix. */
  private fileButton() {
    const button = this.doc.createElement('button');
    const text = this.doc.createElement('span');

    button.type = 'button';
    button.className = 'tfs-tool tfs-tool--menu';
    button.dataset.tool = 'file';
    button.setAttribute('aria-haspopup', 'menu');
    text.textContent = this.labels.file;
    button.append(text, renderIcon(this.doc, 'chevron', this.icons));
    button.addEventListener('click', () => {
      const box = this.anchor(button).getBoundingClientRect();
      const exportLabel = this.onSave ? this.labels.save : this.labels.export;

      openMenu(
        this.doc,
        { x: box.left, y: box.bottom + 4 },
        [
          ...(this.engine ? [{ label: this.labels.openProject, onSelect: () => this.openProject(button) }, ...this.saveItems(button)] : []),
          ...(this.timeline.tracksEditable ? [{ label: this.labels.importMidi, onSelect: () => this.importMidi(button) }] : []),
          ...(this.timeline.state.tracks.some((track) => track.instrument) ? [{ label: this.labels.exportMidi, onSelect: () => this.exportMidi() }] : []),
          ...(this.engine && this.timeline.state.clips.length ? [{ label: this.labels.exportStems, onSelect: () => void this.busy(button, () => this.exportStems()) }] : []),
          { label: exportLabel, onSelect: () => void this.busy(button, () => (this.onSave ? this.onSave(this.context) : this.download())) },
        ],
        this.labels.file,
      );
    });
    this.buttons.set('file', button);

    return button;
  }

  /** An item's element, or the More button while the item is tucked into the More menu. */
  private anchor(element: HTMLElement) {
    return element.classList.contains('tfs-toolbar-tucked') && this.moreButton ? this.moreButton : element;
  }

  /** The More button, which lists the items a compact toolbar tucks away. */
  private more() {
    const button = this.doc.createElement('button');

    button.type = 'button';
    button.className = 'tfs-tool tfs-toolbar-more';
    button.dataset.tool = 'more';
    button.title = this.labels.more;
    button.hidden = true;
    button.setAttribute('aria-label', this.labels.more);
    button.setAttribute('aria-haspopup', 'menu');
    button.append(renderIcon(this.doc, 'more', this.icons));
    button.addEventListener('click', () => this.openMore());
    this.moreButton = button;
    this.placed.set('more', button);

    return button;
  }

  /** The items tucked away, as a menu under the More button. */
  private openMore() {
    const button = this.moreButton;
    if (!button) return;

    const box = button.getBoundingClientRect();
    const at = { x: box.left, y: box.bottom + 4 };
    const items: MenuItem[] = [];

    for (const element of this.root.querySelectorAll<HTMLElement>('.tfs-toolbar-tucked')) {
      if (element instanceof HTMLButtonElement) {
        // Keyboard shortcuts in brackets mean little on a phone
        const label = (element.title || element.getAttribute('aria-label') || element.textContent || '').replace(/\s*\([^)]*\)$/, '');

        items.push({
          label: element.getAttribute('aria-pressed') === 'true' ? `✓ ${label}` : label,
          disabled: element.disabled,
          onSelect: () => element.click(),
        });
      } else if (element.classList.contains('tfs-snap-pick')) {
        const select = element.querySelector('select');
        const current = SNAPS.find(([value]) => value === this.timeline.grid.snap)?.[1] ?? '';
        const snaps = SNAPS.map(([value, text]) => ({
          label: value === this.timeline.grid.snap ? `✓ ${text}` : text,
          onSelect: () => {
            if (select) select.value = value;
            this.timeline.setGrid({ snap: value });
          },
        }));

        items.push({ label: `${this.labels.snap}: ${current}`, onSelect: () => openMenu(this.doc, at, snaps, this.labels.snap) });
      }
    }

    openMenu(this.doc, at, items, this.labels.more);
  }

  /** Turn compact when the screen gets narrower than the compact width, and back. */
  private watchWidth() {
    const view = this.doc.defaultView;
    const compact = this.compact;
    if (!compact || !view?.matchMedia) return;

    const query = view.matchMedia(`(max-width: ${compact.width - 0.02}px)`);
    const update = () => {
      this.isCompact = query.matches;
      this.layout();
    };

    query.addEventListener('change', update);
    this.unsubscribe.push(() => query.removeEventListener('change', update));
    update();
  }

  /** Tuck away the items a compact toolbar doesn't keep, or bring them all back. */
  private layout() {
    if (!this.compact || !this.moreButton) return;

    const keep = new Set(this.compact.keep);
    const ids = new Map([...this.placed].map(([id, element]) => [element, id]));

    this.root.classList.toggle('tfs-toolbar--compact', this.isCompact);
    this.moreButton.hidden = !this.isCompact;

    for (const element of this.root.children) {
      if (element === this.moreButton || !(element instanceof HTMLElement)) continue;

      const id = ids.get(element);

      element.classList.toggle('tfs-toolbar-tucked', this.isCompact && !(id && keep.has(id)));
    }
  }

  /** Download the session as a project; the app format keeps the plugins. */
  private async saveProject(format: ProjectFormat) {
    if (!this.engine) return;

    const { app, projectName } = this.project;
    const { blob, fileName } = await saveProject(format, this.timeline, this.engine, { app, name: projectName, plugins: this.plugins });
    const link = this.doc.createElement('a');

    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /** Pick an app project, a DAWproject, a zipped REAPER project, or an .rpp or Ableton .als with its audio files, and open it. */
  private openProject(button: HTMLButtonElement | undefined) {
    const engine = this.engine;
    if (!engine) return;

    const input = this.doc.createElement('input');

    input.type = 'file';
    input.accept = `.${this.project.app.extension ?? DEFAULT_APP.extension},.dawproject,.als,.zip,.rpp,audio/*`;
    input.multiple = true;
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])];
      if (!files.length) return;

      void this.busy(button, async () => {
        const result = await openProject(files.length === 1 ? files[0]! : files, this.timeline, engine, {
          onSource: this.project.onProjectSource,
          plugins: this.plugins,
        });

        this.project.onProjectOpen?.(result);
      });
    });
    input.click();
  }

  /** Pick a .mid file and add its parts as instrument tracks from the playhead. */
  private importMidi(button: HTMLButtonElement | undefined) {
    const input = this.doc.createElement('input');

    input.type = 'file';
    input.accept = '.mid,.midi,audio/midi';
    input.addEventListener('change', () => {
      const file = input.files?.[0];

      if (file) void this.busy(button, async () => void (await importMidi(file, this.timeline, { at: this.timeline.time })));
    });
    input.click();
  }

  /** Download the instrument tracks as a .mid file. */
  private exportMidi() {
    const { blob, fileName } = exportMidi(this.timeline, { name: this.project.projectName });
    const link = this.doc.createElement('a');

    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /** Download every track as its own WAV file, lined up from the start, with the MIDI and tempo map. */
  private async exportStems() {
    if (!this.engine) return;

    const { app, projectName } = this.project;
    const { blob, fileName } = await exportStems(this.timeline, this.engine, { name: projectName, plugins: this.plugins, app });
    const link = this.doc.createElement('a');

    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  private async download() {
    const link = this.doc.createElement('a');

    link.href = URL.createObjectURL(await this.mix());
    link.download = this.exportName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /** Disable a button while its work runs, so it can't start twice. */
  private async busy(button: HTMLButtonElement | undefined, work: () => void | Promise<void>) {
    if (button?.getAttribute('aria-busy') === 'true') return;

    button?.setAttribute('aria-busy', 'true');
    if (button) button.disabled = true;

    try {
      await work();
    } finally {
      button?.removeAttribute('aria-busy');
      if (button) button.disabled = false;
      this.refresh();
    }
  }

  private place(id: string, element: HTMLElement) {
    if (!this.placed.has(id)) this.placed.set(id, element);
    this.root.append(element);
  }

  private actionButton(action: ToolbarAction) {
    const button = this.doc.createElement('button');

    button.type = 'button';
    button.className = 'tfs-tool';
    button.dataset.tool = action.id;
    button.title = action.label;
    button.setAttribute('aria-label', action.label);
    button.append(renderIcon(this.doc, 'info', { info: action.icon }));
    button.addEventListener('click', () => void this.busy(button, () => action.onClick(this.context)));
    this.actions.set(action.id, { action, button });
    this.placed.set(action.id, button);

    return button;
  }

  private display() {
    const display = createDisplay(this.doc, this.timeline, this.engine, {
      position: this.labels.display,
      tempo: this.labels.tempo,
      meter: this.labels.timeSignature,
    });

    this.unsubscribe.push(display.destroy);

    return display.element;
  }

  private outputMeter() {
    const engine = this.engine!;
    const meter = createMeter(this.doc, engine, () => engine.mixer.master);

    meter.element.classList.add('tfs-meter--output');
    meter.element.title = this.labels.meter;
    this.unsubscribe.push(meter.stop);

    return meter.element;
  }

  private button(item: Exclude<ToolbarItem, '|' | 'snap' | 'display' | 'meter' | 'file' | 'more'>) {
    const button = this.doc.createElement('button');

    button.type = 'button';
    button.className = 'tfs-tool';
    button.dataset.tool = item;
    if (item === 'play') button.classList.add('tfs-tool--primary');
    if (item === 'export' && this.onSave) this.setIcon(button, 'save', this.labels.save);
    else this.setIcon(button, item, this.labels[item]);
    button.addEventListener('click', () => this.run(item));
    this.buttons.set(item, button);

    return button;
  }

  private setIcon(button: HTMLButtonElement, name: IconName, label: string) {
    button.dataset.icon = name;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.replaceChildren(renderIcon(this.doc, name, this.icons));
  }

  private snapPicker() {
    const wrap = this.doc.createElement('label');
    const select = this.doc.createElement('select');

    wrap.className = 'tfs-snap-pick';
    wrap.title = this.labels.snap;
    select.setAttribute('aria-label', this.labels.snap);

    for (const [value, text] of SNAPS) select.add(new Option(text, value, false, value === this.timeline.grid.snap));

    select.addEventListener('change', () => this.timeline.setGrid({ snap: select.value as SnapTo }));
    wrap.append(renderIcon(this.doc, 'snap', this.icons), select);

    return wrap;
  }

  private divider() {
    const divider = this.doc.createElement('span');

    divider.className = 'tfs-toolbar-gap';
    divider.setAttribute('role', 'separator');

    return divider;
  }

  private listen() {
    const refresh = () => this.refresh();

    this.unsubscribe.push(this.timeline.history.on('change', refresh), this.timeline.on('select', refresh), this.timeline.on('range', refresh), this.timeline.on('change', refresh));

    if (this.mixer) this.unsubscribe.push(this.mixer.on('toggle', refresh));
    if (this.browser) this.unsubscribe.push(this.browser.on('toggle', refresh));
    if (this.keys) this.unsubscribe.push(this.keys.on('toggle', refresh));
    if (this.sync) this.unsubscribe.push(this.sync.on('change', refresh));
    if (this.notes) {
      for (const event of ['start', 'stop'] as const) this.unsubscribe.push(this.notes.on(event, refresh));
    }
    if (this.recorder) {
      for (const event of ['arm', 'start', 'stop'] as const) this.unsubscribe.push(this.recorder.on(event, refresh));
    }

    if (this.engine) {
      for (const event of ['play', 'pause', 'end', 'loop'] as const) this.unsubscribe.push(this.engine.on(event, refresh));
    }
  }
}
