import { CAPTURE_IGNORE_ATTRIBUTE } from '../dom-snapshot';

/** What the action pill asks for. `clear` stays in the page; the rest go to native. */
export type OverlayAction = 'insert' | 'copy' | 'clear';

export interface Overlay {
  show(kind: 'hover' | 'selected', el: Element | null): void;
  /** Hide or show everything at once without forgetting what is tracked. */
  setHidden(hidden: boolean): void;
  /** While a capture runs: a spinner in the pill, its buttons disabled. */
  setBusy(busy: boolean): void;
  destroy(): void;
}

// The app's own ink, with a white halo so the line reads on light and dark pages.
const INK = '#111318';
const HALO = '0 0 0 1px #fff';
const WASH = 'rgba(17,19,24,.06)';
const FONT = 'system-ui,-apple-system,sans-serif';
/** Pill ↔ selection gap and the inset kept from the viewport edge, CSS px. */
const GAP = 6;
const MARGIN = 4;

/**
 * Outlines, the size label and the action pill live in a closed shadow root on a
 * capture-ignored host, fixed over the viewport. Only the pill takes pointer
 * input, and only from trusted events. A press stops propagating at the pill, so
 * the page's target and bubbling listeners never see it; a page listener in the
 * capture phase on `window`/`document` still observes the click retargeted to
 * the host (it cannot see inside the closed root, nor forge a trusted press).
 */
export function createOverlay(onAction: (action: OverlayAction) => void): Overlay {
  const host = document.createElement('div');
  host.setAttribute(CAPTURE_IGNORE_ATTRIBUTE, '');
  // `all: initial` keeps the page's inherited text styles out of the shadow tree.
  host.style.cssText =
    'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  const boxes = {
    hover: box('dashed', 'transparent'),
    selected: box('solid', WASH),
  };
  const label = document.createElement('div');
  label.style.cssText = `position:absolute;display:none;font:500 11px/16px ${FONT};color:#fff;background-color:${INK};padding:2px 6px;border-radius:6px;box-shadow:0 0 0 1px rgba(255,255,255,.14);white-space:nowrap`;

  let busy = false;
  const pill = document.createElement('div');
  pill.setAttribute('role', 'toolbar');
  pill.setAttribute('aria-label', 'Selected element');
  pill.style.cssText = `position:absolute;display:none;align-items:center;gap:2px;padding:3px;background-color:${INK};color:#fff;border-radius:8px;box-shadow:0 0 0 1px rgba(255,255,255,.14),0 4px 12px rgba(0,0,0,.24);font:500 12px/16px ${FONT};white-space:nowrap;user-select:none;-webkit-user-select:none;pointer-events:auto`;
  const spinner = document.createElement('span');
  spinner.setAttribute('role', 'progressbar');
  spinner.setAttribute('aria-label', 'Capturing');
  spinner.style.cssText =
    'display:none;box-sizing:border-box;width:12px;height:12px;margin:0 6px;border-radius:50%;border:1.5px solid rgba(255,255,255,.3);border-top-color:#fff';
  // Web Animations rather than a stylesheet: a page's CSP cannot block it.
  spinner.animate?.([{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }], {
    duration: 700,
    iterations: Infinity,
  });
  const actions = [
    button('Insert', 'insert'),
    button('Copy', 'copy'),
    button('✕', 'clear', 'Clear selection'),
  ];
  pill.append(spinner, ...actions);
  // Stop a press at the pill: the page's bubbling listeners never see it.
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick'])
    pill.addEventListener(type, (event) => event.stopPropagation());

  root.append(boxes.hover, boxes.selected, label, pill);
  document.documentElement.append(host);
  const tracked: Record<'hover' | 'selected', Element | null> = { hover: null, selected: null };

  const place = () => {
    for (const kind of ['hover', 'selected'] as const) {
      const el = tracked[kind];
      const b = boxes[kind];
      if (!el || !el.isConnected) {
        b.style.display = 'none';
        continue;
      }
      const r = el.getBoundingClientRect();
      Object.assign(b.style, {
        display: 'block',
        left: `${r.x}px`,
        top: `${r.y}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    }
    const vw = document.documentElement.clientWidth || innerWidth;
    const vh = document.documentElement.clientHeight || innerHeight;
    const onScreen = (r: DOMRect) =>
      r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
    const focus = tracked.hover ?? tracked.selected;
    const focusRect = focus?.isConnected ? focus.getBoundingClientRect() : null;
    if (focus && focusRect && onScreen(focusRect)) {
      const r = focusRect;
      label.textContent = `${focus.tagName.toLowerCase()} · ${Math.round(r.width)}×${Math.round(r.height)}`;
      label.style.display = 'block';
      const own = label.getBoundingClientRect();
      const height = own.height || 20;
      // Above the top-left corner; inside it when the viewport has no room above.
      const above = r.y - height - 4;
      const inside = above < 0;
      Object.assign(label.style, {
        left: `${clamp(inside ? r.x + 4 : r.x, 0, vw - own.width)}px`,
        top: `${inside ? Math.max(0, r.y + 4) : above}px`,
      });
    } else label.style.display = 'none';
    const selected = tracked.selected;
    const selectedRect = selected?.isConnected ? selected.getBoundingClientRect() : null;
    // Scrolled entirely out of view: hide rather than pin to the edge, where it
    // would act on something the user cannot see.
    if (selectedRect && onScreen(selectedRect)) {
      const r = selectedRect;
      pill.style.display = 'flex';
      const { width, height } = pill.getBoundingClientRect();
      const below = r.bottom + GAP;
      const above = r.top - GAP - height;
      const top =
        below + height <= vh - MARGIN
          ? below
          : above >= MARGIN
            ? above
            : vh - height - MARGIN;
      Object.assign(pill.style, {
        left: `${clamp(r.right - width, MARGIN, vw - width - MARGIN)}px`,
        top: `${clamp(top, MARGIN, vh - height - MARGIN)}px`,
      });
    } else pill.style.display = 'none';
  };
  addEventListener('scroll', place, true);
  addEventListener('resize', place);
  return {
    show(kind, el) {
      tracked[kind] = el;
      place();
    },
    setHidden(hidden) {
      host.style.visibility = hidden ? 'hidden' : '';
    },
    setBusy(next) {
      busy = next;
      spinner.style.display = next ? 'inline-block' : 'none';
      for (const action of actions.slice(0, 2)) {
        action.disabled = next;
        action.style.opacity = next ? '0.45' : '';
        if (next) action.style.backgroundColor = 'transparent';
      }
      // The spinner changes the pill's width; keep it right-aligned.
      place();
    },
    destroy() {
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
      host.remove();
    },
  };

  function button(text: string, action: OverlayAction, name?: string): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    if (name) {
      el.setAttribute('aria-label', name);
      el.title = name;
    }
    el.style.cssText =
      'appearance:none;-webkit-appearance:none;margin:0;border:0;padding:4px 8px;border-radius:5px;background-color:transparent;color:inherit;font:inherit;cursor:default;outline-offset:1px';
    // Hover is inline state: a stylesheet in the page could be refused by its CSP.
    el.addEventListener('pointerenter', () => {
      if (!el.disabled) el.style.backgroundColor = 'rgba(255,255,255,.14)';
    });
    el.addEventListener('pointerleave', () => {
      el.style.backgroundColor = 'transparent';
    });
    el.addEventListener('click', (event) => {
      event.preventDefault();
      if (!event.isTrusted || el.disabled || (busy && action !== 'clear')) return;
      onAction(action);
    });
    return el;
  }
}

function box(style: 'solid' | 'dashed', background: string): HTMLDivElement {
  const el = document.createElement('div');
  // `border-radius` first: jsdom's CSS parser drops the whole declaration list when it
  // follows the border longhands.
  el.style.cssText = `position:absolute;display:none;box-sizing:border-box;border-radius:2px;border-width:1.5px;border-style:${style};border-color:${INK};box-shadow:${HALO};background:${background}`;
  return el;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, Math.max(min, max)));
