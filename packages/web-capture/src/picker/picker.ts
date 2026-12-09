import { CAPTURE_IGNORE_ATTRIBUTE } from '../dom-snapshot';
import type { PickedElement, PickerMessage } from '../bridge/protocol';
import { describeElement } from './describe';
import { createOverlay, type Overlay, type OverlayAction } from './overlay';

export interface Picker {
  setPicking(on: boolean): void;
  clearSelection(): void;
  revalidate(): void;
  /**
   * Hold the action pill busy: it shows a spinner and refuses Insert/Copy.
   * Nestable; the returned release is idempotent.
   */
  markBusy(): () => void;
  /**
   * The editor's own busy state, for the whole operation (capture plus insert
   * or copy on the editor side). Same effect as {@link markBusy}; idempotent.
   */
  setBusy(on: boolean): void;
}

/** What the picker would pick for this event target: an element outside Crystal's own overlay. */
function pickable(el: unknown): Element | null {
  return el instanceof Element && !el.closest(`[${CAPTURE_IGNORE_ATTRIBUTE}]`)
    ? el
    : null;
}

/**
 * The element the picker would pick under a pointer at viewport CSS px `(x, y)`, at the page's
 * current scroll — the deepest one, through open shadow roots as an event's path reaches it.
 */
export function elementAtPoint(x: number, y: number): PickedElement | null {
  let el = document.elementFromPoint(x, y);
  for (
    let inner = el?.shadowRoot?.elementFromPoint(x, y);
    inner && inner !== el;
  ) {
    el = inner;
    inner = el.shadowRoot?.elementFromPoint(x, y);
  }
  const picked = pickable(el);
  return picked ? describeElement(picked) : null;
}

/** How long a posted action holds the pill when the editor never answers. */
export const SELF_HOLD_FALLBACK_MS = 3000;

const SWALLOWED_EVENTS = [
  'pointerdown',
  'mousedown',
  'pointerup',
  'mouseup',
  'auxclick',
  'dblclick',
];

/**
 * In-page element picker: hover outline, click to select, ArrowUp/ArrowDown to walk to the
 * parent / back down, Escape to clear then exit. The selection is reported to native as a
 * description (name, tag, path, rect). The selection's outline and its
 * action pill (Insert · Copy · ✕) stay until the selection is cleared; turning picking off
 * removes only the hover outline. The overlay exists while picking or while something is
 * selected.
 */
export function createPicker(post: (message: PickerMessage) => void): Picker {
  let picking = false;
  let overlay: Overlay | null = null;
  let selected: Element | null = null;
  let busy = 0;
  let releaseHostBusy: (() => void) | null = null;
  const trail: Element[] = []; // children visited by ArrowUp, for ArrowDown

  // Held from the moment an action is posted until the editor answers, so a
  // second press in the gap (a double-click, Insert then Copy) posts nothing
  // before the editor's setBusy(true) arrives over IPC.
  let releaseSelfHold: (() => void) | null = null;
  let selfHoldTimer: ReturnType<typeof setTimeout> | undefined;
  const endSelfHold = () => {
    clearTimeout(selfHoldTimer);
    releaseSelfHold?.();
    releaseSelfHold = null;
  };
  const onAction = (action: OverlayAction) => {
    if (action === 'clear') select(null);
    else if (selected && busy === 0) {
      releaseSelfHold = api.markBusy();
      // An action the editor dropped (no setBusy(true) follows) must not leave
      // the pill stuck.
      selfHoldTimer = setTimeout(endSelfHold, SELF_HOLD_FALLBACK_MS);
      post({ type: 'action', action });
    }
  };
  /** Create or drop the overlay to match what it has to show. */
  const sync = () => {
    const needed = picking || selected !== null;
    if (needed && !overlay) {
      overlay = createOverlay(onAction);
      overlay.setBusy(busy > 0);
    } else if (!needed && overlay) {
      overlay.destroy();
      overlay = null;
    }
    overlay?.show('selected', selected);
  };
  const select = (el: Element | null, keepTrail = false) => {
    selected = el;
    if (!keepTrail) trail.length = 0;
    sync();
    post({ type: 'selection', selection: el ? describeElement(el) : null });
  };
  const target = (event: Event): Element | null =>
    pickable(event.composedPath()[0]);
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
        addEventListener('pointermove', onMove, true);
        addEventListener('click', onClick, true);
        for (const type of SWALLOWED_EVENTS)
          addEventListener(type, swallow, true);
        addEventListener('keydown', onKey, true);
      } else {
        removeEventListener('pointermove', onMove, true);
        removeEventListener('click', onClick, true);
        for (const type of SWALLOWED_EVENTS)
          removeEventListener(type, swallow, true);
        removeEventListener('keydown', onKey, true);
        overlay?.show('hover', null);
      }
      sync();
      post({ type: 'picking', on });
    },
    clearSelection() {
      select(null);
    },
    revalidate() {
      if (selected && !selected.isConnected) select(null);
    },
    setBusy(on) {
      if (on) {
        // The editor took over: its own hold lasts until setBusy(false).
        clearTimeout(selfHoldTimer);
        releaseHostBusy ??= api.markBusy();
        return;
      }
      releaseHostBusy?.();
      releaseHostBusy = null;
      endSelfHold();
    },
    markBusy() {
      busy += 1;
      overlay?.setBusy(true);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        busy -= 1;
        if (busy === 0) overlay?.setBusy(false);
      };
    },
  };
  return api;
}
