import { CAPTURE_IGNORE_ATTRIBUTE } from '../dom-snapshot';
import { PICK_SELECTION_KEY, type PickerMessage } from '../bridge/protocol';
import { describeElement } from './describe';
import { createOverlay, type Overlay } from './overlay';

export interface Picker {
  setPicking(on: boolean): void;
  clearSelection(): void;
  revalidate(): void;
  selected(): Element | null;
  /**
   * Hide the picker's outlines while a capture snapshots the live viewport, so they are not
   * baked into its rasters. Nestable. Suspensions are counted even while picking is off, so
   * an overlay created mid-capture (picking turned on during it) starts hidden. Returns
   * whether an overlay is on screen (and so whether the caller must wait for the hide to paint).
   */
  suspendOverlay(): boolean;
  resumeOverlay(): void;
}

const SWALLOWED_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick', 'dblclick'];

/**
 * In-page element picker: hover outline, click to select, ArrowUp/ArrowDown to walk to the
 * parent / back down, Escape to clear then exit. The selection is published under
 * `PICK_SELECTION_KEY` so a capture can root itself there. Turning picking off keeps the
 * selection (so Insert/Copy still work); only its outline goes away.
 */
export function createPicker(post: (message: PickerMessage) => void): Picker {
  const slot = globalThis as unknown as Record<string, unknown>;
  let picking = false;
  let overlay: Overlay | null = null;
  let selected: Element | null = null;
  let suspended = 0;
  const trail: Element[] = []; // children visited by ArrowUp, for ArrowDown

  const select = (el: Element | null, keepTrail = false) => {
    selected = el;
    if (el) slot[PICK_SELECTION_KEY] = el;
    else delete slot[PICK_SELECTION_KEY];
    if (!keepTrail) trail.length = 0;
    overlay?.show('selected', el);
    post({ type: 'selection', selection: el ? describeElement(el) : null });
  };
  const target = (event: Event): Element | null => {
    const el = event.composedPath()[0];
    return el instanceof Element && !el.closest(`[${CAPTURE_IGNORE_ATTRIBUTE}]`) ? el : null;
  };
  const onMove = (event: Event) => overlay?.show('hover', target(event));
  const onClick = (event: Event) => {
    const el = target(event);
    if (!el) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    select(el);
  };
  const swallow = (event: Event) => {
    if (!target(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (selected) select(null);
      else api.setPicking(false);
    } else if (
      event.key === 'ArrowUp' &&
      selected?.parentElement &&
      selected.parentElement !== document.documentElement
    ) {
      event.preventDefault();
      trail.push(selected);
      select(selected.parentElement, true);
    } else if (event.key === 'ArrowDown' && selected) {
      event.preventDefault();
      const next = trail.pop() ?? selected.firstElementChild;
      if (next) select(next, true);
    }
  };

  const api: Picker = {
    setPicking(on) {
      if (on === picking) return;
      picking = on;
      if (on) {
        overlay = createOverlay();
        overlay.setHidden(suspended > 0);
        overlay.show('selected', selected);
        addEventListener('pointermove', onMove, true);
        addEventListener('click', onClick, true);
        for (const type of SWALLOWED_EVENTS) addEventListener(type, swallow, true);
        addEventListener('keydown', onKey, true);
      } else {
        removeEventListener('pointermove', onMove, true);
        removeEventListener('click', onClick, true);
        for (const type of SWALLOWED_EVENTS) removeEventListener(type, swallow, true);
        removeEventListener('keydown', onKey, true);
        overlay?.destroy();
        overlay = null;
      }
      post({ type: 'picking', on });
    },
    clearSelection() {
      select(null);
    },
    revalidate() {
      if (selected && !selected.isConnected) select(null);
    },
    selected: () => selected,
    suspendOverlay() {
      suspended += 1;
      overlay?.setHidden(true);
      return overlay !== null;
    },
    resumeOverlay() {
      suspended = Math.max(0, suspended - 1);
      if (suspended === 0) overlay?.setHidden(false);
    },
  };
  return api;
}
