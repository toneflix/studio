import type { PluginRack, PluginSlot } from '@toneflix/studio-plugins';
import { openMenu } from '@toneflix/studio-timeline';
import { openFloatingWindow, shrinkToFit } from './floating-window.ts';
import { type IconSet } from './icons.ts';

/** A plugin offered in the add menu. */
export interface PluginChoice {
  name: string;
  url: string;
}

export interface InsertsLabels {
  add: string;
  bypass: string;
  open: string;
  moveUp: string;
  moveDown: string;
  remove: string;
  close: string;
  loading: string;
  failed: string;
}

export const DEFAULT_INSERTS_LABELS: InsertsLabels = {
  add: 'Add plugin',
  bypass: 'Bypass',
  open: 'Open editor',
  moveUp: 'Move up',
  moveDown: 'Move down',
  remove: 'Remove',
  close: 'Close',
  loading: 'Loading…',
  failed: 'Failed to load',
};

export interface InsertsOptions {
  /** Plugins the add button offers */
  catalog?: PluginChoice[];
  /** Pick a plugin your own way instead of the built-in menu; resolve to null to cancel */
  pick?: (track: string | null) => Promise<PluginChoice | null>;
  labels?: InsertsLabels;
  icons?: Partial<IconSet>;
  /** The element plugin editors and the add menu stay inside, such as the studio's container; the page by default */
  container?: HTMLElement;
}

/**
 * Put the add menu by its button, inside the container's visible box: below the
 * button, or above when there is more room there, scrolling when it is still too long.
 */
const placeMenu = (menu: HTMLElement, button: HTMLElement, container?: HTMLElement) => {
  const view = menu.ownerDocument.defaultView;
  const box = button.getBoundingClientRect();
  const bounds = container?.getBoundingClientRect();
  const top = Math.max(0, bounds?.top ?? 0) + 8;
  const bottom = Math.min(view?.innerHeight ?? 0, bounds?.bottom ?? Infinity) - 8;
  const left = Math.max(0, bounds?.left ?? 0) + 8;
  const right = Math.min(view?.innerWidth ?? 0, bounds?.right ?? Infinity) - 8;
  const below = bottom - box.bottom - 2;
  const above = box.top - top - 2;
  const height = menu.scrollHeight;
  const down = height <= below || below >= above;

  menu.style.maxHeight = `${Math.max(80, down ? below : above)}px`;
  menu.style.left = `${Math.max(left, Math.min(box.left, right - menu.offsetWidth))}px`;
  menu.style.top = down ? `${box.bottom + 2}px` : `${box.top - 2 - Math.min(height, above)}px`;
};

const editors = new WeakMap<PluginSlot, { close: () => void }>();

/** A floating window with a plugin's own editor in it. Opening it again brings it forward. */
export const openPluginEditor = async (doc: Document, rack: PluginRack, slot: PluginSlot, options: Pick<InsertsOptions, 'labels' | 'icons' | 'container'> = {}) => {
  const open = editors.get(slot);
  if (open) return open;

  const labels = options.labels ?? DEFAULT_INSERTS_LABELS;
  let editor: Element | null = null;
  const win = openFloatingWindow(doc, {
    title: slot.vendor ? `${slot.name} · ${slot.vendor}` : slot.name,
    close: labels.close,
    icons: options.icons,
    container: options.container,
    onClose: () => {
      editors.delete(slot);
      off();
      if (editor) rack.closeEditor(slot, editor);
    },
  });
  const body = win.body;
  const handle = { close: () => win.close() };
  const off = rack.on('change', () => {
    if (!rack.chainIds.some((id) => rack.slots(id).includes(slot))) handle.close();
  });

  win.element.setAttribute('aria-label', slot.name);
  body.textContent = labels.loading;
  editors.set(slot, handle);

  try {
    editor = await rack.openEditor(slot);
    body.replaceChildren(editor);
    if (editor instanceof HTMLElement) shrinkToFit(editor);
    win.fit();
  } catch {
    body.textContent = labels.failed;
  }

  return handle;
};

/** The insert being dragged, so drops only land in its own chain. */
let dragging: { track: string | null; id: string } | null = null;

/**
 * A channel's insert slots: each plugin with a bypass switch, its name (opens its
 * editor) and a remove button, then an add button. Drag a plugin to reorder the
 * chain, or right-click it for a menu.
 */
export const createInserts = (doc: Document, rack: PluginRack, track: string | null, options: InsertsOptions = {}) => {
  const labels = options.labels ?? DEFAULT_INSERTS_LABELS;
  const element = doc.createElement('div');
  const list = doc.createElement('div');
  const add = doc.createElement('button');
  let menu: HTMLElement | null = null;

  element.className = 'tfs-inserts';
  list.className = 'tfs-inserts-list';
  add.type = 'button';
  add.className = 'tfs-insert tfs-insert--add';
  add.textContent = '+';
  add.title = labels.add;
  add.setAttribute('aria-label', labels.add);
  element.append(list, add);

  const closeMenu = () => {
    menu?.remove();
    menu = null;
    doc.removeEventListener('pointerdown', outside, true);
  };
  const outside = (e: Event) => {
    if (!menu?.contains(e.target as Node) && e.target !== add) closeMenu();
  };

  const insert = async (choice: PluginChoice) => {
    add.disabled = true;
    add.textContent = '…';

    try {
      const slot = await rack.add(track, choice.url);

      void openPluginEditor(doc, rack, slot, options);
    } catch {
      add.title = `${labels.failed}: ${choice.name}`;
    } finally {
      add.disabled = false;
      add.textContent = '+';
    }
  };

  add.addEventListener('click', async () => {
    if (menu) return closeMenu();

    if (options.pick) {
      const choice = await options.pick(track);

      if (choice) await insert(choice);

      return;
    }

    menu = doc.createElement('div');
    menu.className = 'tfs-insert-menu';
    menu.setAttribute('role', 'menu');

    for (const choice of options.catalog ?? []) {
      const item = doc.createElement('button');

      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.textContent = choice.name;
      item.addEventListener('click', () => {
        closeMenu();
        void insert(choice);
      });
      menu.append(item);
    }

    doc.body.append(menu);
    placeMenu(menu, add, options.container);
    doc.addEventListener('pointerdown', outside, true);
  });

  const render = () => {
    list.replaceChildren(
      ...rack.slots(track).map((slot) => {
        const row = doc.createElement('div');
        const power = doc.createElement('button');
        const name = doc.createElement('button');
        const remove = doc.createElement('button');

        row.className = 'tfs-insert';
        row.dataset.bypass = String(slot.bypass);
        power.type = 'button';
        power.className = 'tfs-insert-power';
        power.title = labels.bypass;
        power.setAttribute('aria-label', `${labels.bypass} ${slot.name}`);
        power.setAttribute('aria-pressed', String(slot.bypass));
        power.addEventListener('click', () => rack.setBypass(track, slot.id, !slot.bypass));
        name.type = 'button';
        name.className = 'tfs-insert-name';
        name.textContent = slot.name;
        name.title = slot.vendor ? `${slot.name} · ${slot.vendor}` : slot.name;
        name.addEventListener('click', () => void openPluginEditor(doc, rack, slot, options));
        remove.type = 'button';
        remove.className = 'tfs-insert-remove';
        remove.title = labels.remove;
        remove.setAttribute('aria-label', `${labels.remove} ${slot.name}`);
        remove.textContent = '×';
        remove.addEventListener('click', () => rack.remove(track, slot.id));
        row.append(power, name, remove);
        row.draggable = true;
        row.addEventListener('dragstart', (e) => {
          dragging = { track, id: slot.id };
          e.dataTransfer?.setData('text/plain', slot.name);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        });
        row.addEventListener('dragend', () => {
          dragging = null;
          row.classList.remove('tfs-insert--drop');
        });
        row.addEventListener('dragover', (e) => {
          if (dragging?.track !== track || dragging.id === slot.id) return;

          e.preventDefault();
          row.classList.add('tfs-insert--drop');
        });
        row.addEventListener('dragleave', () => row.classList.remove('tfs-insert--drop'));
        row.addEventListener('drop', (e) => {
          row.classList.remove('tfs-insert--drop');
          if (dragging?.track !== track) return;

          e.preventDefault();
          rack.move(track, dragging.id, rack.slots(track).indexOf(slot));
          dragging = null;
        });
        row.addEventListener('contextmenu', (e) => {
          const chain = rack.slots(track);
          const index = chain.indexOf(slot);

          e.preventDefault();
          openMenu(
            doc,
            { x: e.clientX, y: e.clientY },
            [
              { label: labels.open, onSelect: () => void openPluginEditor(doc, rack, slot, options) },
              { label: `${slot.bypass ? '✓ ' : ''}${labels.bypass}`, onSelect: () => rack.setBypass(track, slot.id, !slot.bypass) },
              { label: labels.moveUp, disabled: index === 0, onSelect: () => rack.move(track, slot.id, index - 1) },
              { label: labels.moveDown, disabled: index === chain.length - 1, onSelect: () => rack.move(track, slot.id, index + 1) },
              { label: labels.remove, danger: true, onSelect: () => rack.remove(track, slot.id) },
            ],
            slot.name,
          );
        });

        return row;
      }),
    );
  };

  const off = rack.on('change', ({ track: changed }) => changed === track && render());

  add.hidden = !options.pick && !options.catalog?.length;
  render();

  return {
    element,
    stop: () => {
      off();
      closeMenu();
    },
  };
};
