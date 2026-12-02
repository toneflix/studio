import type { BusInfo, Mixer, Send } from '@toneflix/studio-audio';
import { openMenu, type MenuItem } from '@toneflix/studio-timeline';
import { faderToGain, formatDb, gainToFader } from './fader.ts';

export interface SendsLabels {
  sends: string;
  addSend: string;
  newBus: string;
  pre: string;
  post: string;
  reset: string;
  remove: string;
}

export const DEFAULT_SENDS_LABELS: SendsLabels = {
  sends: 'Sends',
  addSend: 'Add send',
  newBus: 'New bus',
  pre: 'Pre-fader',
  post: 'Post-fader',
  reset: 'Reset to 0 dB',
  remove: 'Remove send',
};

export interface SendsOptions {
  labels?: SendsLabels;
  /** Top of a send's level, as linear gain */
  maxLevel?: number;
  /** Makes a bus for "New bus"; the item is left out without it */
  newBus?: () => BusInfo | null;
  /** A bus's colour */
  colorOf?: (bus: BusInfo) => string;
}

/** Pixels of sideways drag that turn a send from bottom to top. */
const TRAVEL = 120;

const menuAt = (element: Element) => {
  const box = element.getBoundingClientRect();

  return { x: box.left, y: box.bottom + 2 };
};

/**
 * A channel's sends: one bar per bus it sends to, dragged sideways to set the
 * level and tapped for pre or post fader and removal, then an add button.
 */
export const createSends = (doc: Document, mixer: Mixer, id: string, options: SendsOptions = {}) => {
  const labels = options.labels ?? DEFAULT_SENDS_LABELS;
  const max = options.maxLevel ?? 2;
  const element = doc.createElement('div');
  const list = doc.createElement('div');
  const add = doc.createElement('button');

  const sends = () => mixer.channel(id).settings.sends ?? [];
  const write = (next: readonly Send[]) => mixer.set(id, { sends: next });
  const update = (bus: string, change: Partial<Send>) => write(sends().map((send) => (send.bus === bus ? { ...send, ...change } : send)));
  const sendTo = (bus: string) => write([...sends(), { bus, level: 1 }]);

  element.className = 'tfs-sends';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', labels.sends);
  list.className = 'tfs-sends-list';
  add.type = 'button';
  add.className = 'tfs-send tfs-send--add';
  add.textContent = '+';
  add.title = labels.addSend;
  add.setAttribute('aria-label', labels.addSend);
  element.append(list, add);

  add.addEventListener('click', () => {
    const taken = new Set(sends().map((send) => send.bus));
    const items: MenuItem[] = mixer
      .destinations(id)
      .filter((bus) => !taken.has(bus.id))
      .map((bus) => ({ label: bus.name, onSelect: () => sendTo(bus.id) }));

    if (options.newBus) {
      items.push({
        label: labels.newBus,
        onSelect: () => {
          const bus = options.newBus?.();

          if (bus) sendTo(bus.id);
        },
      });
    }

    if (items.length) openMenu(doc, menuAt(add), items, labels.addSend);
  });

  const row = (send: Send, bus: BusInfo) => {
    const level = () => sends().find((other) => other.bus === send.bus)?.level ?? send.level;
    const bar = doc.createElement('div');
    const name = doc.createElement('span');
    const value = doc.createElement('span');
    const show = (level: number) => {
      bar.style.setProperty('--level', String(gainToFader(level, max)));
      value.textContent = formatDb(level);
      bar.setAttribute('aria-valuenow', String(gainToFader(level, max)));
      bar.setAttribute('aria-valuetext', `${formatDb(level)} dB`);
    };
    const menu = () =>
      openMenu(
        doc,
        menuAt(bar),
        [
          { label: `${send.pre ? '✓ ' : ''}${labels.pre}`, onSelect: () => update(send.bus, { pre: true }) },
          { label: `${send.pre ? '' : '✓ '}${labels.post}`, onSelect: () => update(send.bus, { pre: false }) },
          { label: labels.reset, onSelect: () => update(send.bus, { level: 1 }) },
          { label: labels.remove, danger: true, onSelect: () => write(sends().filter((other) => other.bus !== send.bus)) },
        ],
        bus.name,
      );

    bar.className = 'tfs-send';
    bar.tabIndex = 0;
    bar.dataset.pre = String(!!send.pre);
    bar.style.setProperty('--send', options.colorOf?.(bus) ?? bus.color ?? 'var(--tfs-mixer-bus, #8d8d96)');
    bar.setAttribute('role', 'slider');
    bar.setAttribute('aria-label', `${labels.sends}: ${bus.name}`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '1');
    bar.title = `${bus.name} · ${send.pre ? labels.pre : labels.post}`;
    name.className = 'tfs-send-name';
    name.textContent = bus.name;
    value.className = 'tfs-send-db';
    bar.append(name, value);
    show(send.level);

    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;

      const startX = e.clientX;
      const start = gainToFader(level(), max);
      const pointer = e.pointerId;
      let moved = false;
      const move = (m: PointerEvent) => {
        if (!moved && Math.abs(m.clientX - startX) < 4) return;

        moved = true;
        update(send.bus, { level: faderToGain(start + (m.clientX - startX) / TRAVEL, max) });
      };
      const up = (u: PointerEvent) => {
        if (u.pointerId !== pointer) return;

        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
        if (!moved && u.type === 'pointerup') menu();
      };

      e.preventDefault();
      bar.setPointerCapture?.(e.pointerId);
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
    bar.addEventListener('keydown', (e) => {
      const steps: Record<string, number> = { ArrowUp: 0.01, ArrowRight: 0.01, ArrowDown: -0.01, ArrowLeft: -0.01, PageUp: 0.1, PageDown: -0.1 };
      const share = gainToFader(level(), max);

      if (e.key in steps) update(send.bus, { level: faderToGain(share + steps[e.key]!, max) });
      else if (e.key === 'Enter' || e.key === ' ') menu();
      else if (e.key === 'Delete' || e.key === 'Backspace') write(sends().filter((other) => other.bus !== send.bus));
      else return;

      e.preventDefault();
    });

    return { bar, show };
  };

  let rows = new Map<string, { bar: HTMLElement; show: (level: number) => void; key: string }>();

  /** Draw the sends again, keeping rows whose bus and tap are unchanged so a drag carries on. */
  const render = () => {
    const buses = new Map(mixer.buses.map((bus) => [bus.id, bus]));
    const next = new Map<string, { bar: HTMLElement; show: (level: number) => void; key: string }>();

    for (const send of sends()) {
      const bus = buses.get(send.bus);
      if (!bus) continue;

      const key = `${bus.name}|${bus.color ?? ''}|${!!send.pre}`;
      const kept = rows.get(send.bus);

      if (kept?.key === key) {
        kept.show(send.level);
        next.set(send.bus, kept);
        continue;
      }

      next.set(send.bus, { ...row(send, bus), key });
    }

    const bars = [...next.values()].map((entry) => entry.bar);

    if (bars.some((bar, index) => list.children[index] !== bar) || list.children.length !== bars.length) list.replaceChildren(...bars);

    rows = next;
    add.hidden = !options.newBus && !mixer.destinations(id).some((bus) => !next.has(bus.id));
  };

  render();

  return { element, render };
};
