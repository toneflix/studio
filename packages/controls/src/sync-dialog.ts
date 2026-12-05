import type { StudioSync } from '@toneflix/studio-sync';
import { renderIcon, type IconSet } from './icons.ts';

export interface SyncLabels {
  title: string;
  close: string;
  midi: string;
  midiHint: string;
  allowMidi: string;
  noMidi: string;
  midiDenied: string;
  sendClock: string;
  followClock: string;
  off: string;
  following: string;
  waiting: string;
  link: string;
  linkHint: string;
  join: string;
  leave: string;
  bridgeWaiting: string;
  linkMissing: string;
  linkJoining: string;
  linkSession: string;
  linkAlone: string;
  oneApp: string;
  apps: string;
  playing: string;
  stopped: string;
  reaper: string;
  reaperHint: string;
  connectReaper: string;
  disconnectReaper: string;
  reaperWaiting: string;
  reaperMissing: string;
  reaperLive: string;
  reaperFiles: string;
}

export const DEFAULT_SYNC_LABELS: SyncLabels = {
  title: 'Sync',
  close: 'Close',
  midi: 'MIDI clock',
  midiHint: 'Keep play, stop, position and tempo in step with a DAW or hardware on a MIDI port. On one computer, use a virtual port such as IAC Driver (macOS) or loopMIDI (Windows).',
  allowMidi: 'Allow MIDI',
  noMidi: 'This browser has no MIDI access.',
  midiDenied: 'MIDI access was not allowed.',
  sendClock: 'Send clock to',
  followClock: 'Follow clock from',
  off: 'Off',
  following: 'Following at {bpm} BPM',
  waiting: 'Waiting for clock…',
  link: 'Ableton Link',
  linkHint: 'Share tempo, bars and play with Live, Bitwig, Traktor and other Link apps on this network. Needs the Toneflix Studio bridge app running on this computer.',
  join: 'Join Link',
  leave: 'Leave Link',
  bridgeWaiting: 'Looking for the bridge on this computer…',
  linkMissing: 'The bridge is running without Link: {reason}',
  linkJoining: 'Joining the Link session…',
  linkSession: '{bpm} BPM · {peers} · {state}',
  linkAlone: 'No other Link apps yet',
  oneApp: '1 other app',
  apps: '{n} other apps',
  playing: 'playing',
  stopped: 'stopped',
  reaper: 'REAPER',
  reaperHint: 'Work on this session in REAPER and here at once: tracks, clips, mixing, automation, play and position stay in step both ways. Needs the bridge app and its Toneflix Studio script running in REAPER.',
  connectReaper: 'Sync with REAPER',
  disconnectReaper: 'Stop syncing',
  reaperWaiting: 'Waiting for REAPER: run the Toneflix Studio sync script from its Actions list.',
  reaperMissing: 'The bridge is running without REAPER sync.',
  reaperLive: 'In step with {project}',
  reaperFiles: ' · moving {n} audio files',
};

export interface SyncDialogOptions {
  labels?: Partial<SyncLabels>;
  icons?: Partial<IconSet>;
}

/** A dialog to turn sync on and off and see how it is doing; it stays up to date while open. */
export const createSyncDialog = (doc: Document, sync: StudioSync, options: SyncDialogOptions = {}) => {
  const labels = { ...DEFAULT_SYNC_LABELS, ...options.labels };
  const dialog = doc.createElement('dialog');
  const head = doc.createElement('div');
  const title = doc.createElement('h2');
  const close = doc.createElement('button');
  const body = doc.createElement('div');

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
    const node = doc.createElement(tag);

    if (className) node.className = className;
    if (text) node.textContent = text;

    return node;
  };

  /** A labelled picker of ports, with Off first. */
  const picker = (label: string, ports: { id: string; name: string }[], current: string | null, pick: (id: string | null) => void) => {
    const row = el('label', 'tfs-sync-row');
    const select = el('select');

    select.append(new Option(labels.off, ''), ...ports.map((port) => new Option(port.name, port.id)));
    select.value = current ?? '';
    select.addEventListener('change', () => pick(select.value || null));
    row.append(el('span', undefined, label), select);

    return row;
  };

  const midiSection = () => {
    const section = el('section', 'tfs-sync-section');

    section.append(el('h3', undefined, labels.midi), el('p', 'tfs-sync-hint', labels.midiHint));

    if (!sync.midiSupported) section.append(el('p', 'tfs-sync-status', labels.noMidi));
    else if (!sync.midiReady) {
      const allow = el('button', 'tfs-sync-button', labels.allowMidi);

      allow.type = 'button';
      allow.addEventListener('click', () => void sync.enableMidi());
      section.append(allow);
      if (sync.midiError) section.append(el('p', 'tfs-sync-status', labels.midiDenied));
    } else {
      section.append(
        picker(labels.sendClock, sync.outputs, sync.clockOutput?.id ?? null, (id) => void sync.sendClock(id)),
        picker(labels.followClock, sync.inputs, sync.clockInput?.id ?? null, (id) => void sync.followClock(id)),
      );

      if (sync.clockInput) {
        const bpm = sync.clockTempo;

        section.append(el('p', 'tfs-sync-status', bpm === null ? labels.waiting : labels.following.replace('{bpm}', bpm.toFixed(1))));
      }
    }

    return section;
  };

  /** A redraw put off while a picker had focus */
  let pending = false;

  const linkSection = () => {
    const section = el('section', 'tfs-sync-section');
    const toggle = el('button', 'tfs-sync-button', sync.linkEnabled ? labels.leave : labels.join);

    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', String(sync.linkEnabled));
    toggle.addEventListener('click', () => sync.setLink(!sync.linkEnabled));
    section.append(el('h3', undefined, labels.link), el('p', 'tfs-sync-hint', labels.linkHint), toggle);

    if (!sync.linkEnabled) return section;

    const bridge = sync.bridge;
    const state = sync.linkState;
    const status = el('p', 'tfs-sync-status');

    if (bridge.status !== 'open') status.textContent = labels.bridgeWaiting;
    else if (!bridge.offers('link')) status.textContent = labels.linkMissing.replace('{reason}', bridge.unavailable('link') ?? '');
    else if (!state) status.textContent = labels.linkJoining;
    else {
      const peers = !state.peers ? labels.linkAlone : state.peers === 1 ? labels.oneApp : labels.apps.replace('{n}', String(state.peers));

      status.textContent = labels.linkSession.replace('{bpm}', state.bpm.toFixed(1)).replace('{peers}', peers).replace('{state}', state.playing ? labels.playing : labels.stopped);
      status.dataset.state = 'on';
    }

    section.append(status);

    return section;
  };

  const reaperSection = () => {
    const section = el('section', 'tfs-sync-section');
    const toggle = el('button', 'tfs-sync-button', sync.reaperEnabled ? labels.disconnectReaper : labels.connectReaper);

    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', String(sync.reaperEnabled));
    toggle.addEventListener('click', () => sync.setReaper(!sync.reaperEnabled));
    section.append(el('h3', undefined, labels.reaper), el('p', 'tfs-sync-hint', labels.reaperHint), toggle);

    const live = sync.reaperSync;
    if (!live) return section;

    const bridge = sync.bridge;
    const status = el('p', 'tfs-sync-status');

    if (bridge.status !== 'open') status.textContent = labels.bridgeWaiting;
    else if (!bridge.offers('reaper')) status.textContent = labels.reaperMissing;
    else if (!live.connected) status.textContent = labels.reaperWaiting;
    else {
      status.textContent = labels.reaperLive.replace('{project}', live.project || 'REAPER') + (live.pending ? labels.reaperFiles.replace('{n}', String(live.pending)) : '');
      status.dataset.state = 'on';
    }

    section.append(status);

    return section;
  };

  const update = () => {
    if (!dialog.open) return;

    // Keep focus on a picker that is being used, so redraws don't steal it
    pending = dialog.contains(doc.activeElement) && doc.activeElement?.tagName === 'SELECT';
    if (pending) return;

    body.replaceChildren(midiSection(), linkSection(), ...(sync.reaperSupported ? [reaperSection()] : []));
  };

  dialog.className = 'tfs-dialog tfs-sync';
  head.className = 'tfs-dialog-head';
  title.textContent = labels.title;
  close.type = 'button';
  close.className = 'tfs-tool';
  close.title = labels.close;
  close.setAttribute('aria-label', labels.close);
  close.append(renderIcon(doc, 'close', options.icons));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  dialog.addEventListener('focusout', () => pending && queueMicrotask(update));
  body.className = 'tfs-sync-body';
  head.append(title, close);
  dialog.append(head, body);
  dialog.setAttribute('aria-label', labels.title);
  doc.body.append(dialog);

  const off = sync.on('change', update);

  return {
    element: dialog,
    open() {
      if (!dialog.open) dialog.showModal();
      update();
    },
    update,
    destroy() {
      off();
      dialog.remove();
    },
  };
};
