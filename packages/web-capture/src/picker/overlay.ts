import { CAPTURE_IGNORE_ATTRIBUTE } from '../dom-snapshot';
import { elementHint, targetLabel } from './describe';

/** What the action pill asks for. `clear` stays in the page; the rest go to native. */
export type OverlayAction = 'insert' | 'copy' | 'clear';

export interface Overlay {
  show(kind: 'hover' | 'selected', el: Element | null): void;
  /** While a capture runs: a spinner in the pill, its buttons disabled. */
  setBusy(busy: boolean): void;
  destroy(): void;
}

// The app's own ink, for the label and the pill.
const INK = '#111318';
/**
 * The target's paint is the app's accent (`--accent` in the product stylesheet), the violet
 * the canvas also uses for component selection. The page under it can be any colour, so the
 * tint alone never has to carry the target: a two-tone halo (white inside, ink outside) keeps
 * its edge readable on light, dark and colourful pages alike.
 */
const ACCENT = '124,91,245';
const FONT = 'system-ui,-apple-system,sans-serif';
/** Pill ↔ selection gap and the inset kept from the viewport edge, CSS px. */
const GAP = 6;
const MARGIN = 4;

type Kind = 'hover' | 'selected';

/**
 * How each target is painted ON the element rather than around it: a tint over its content
 * box, a flat, fainter tint over its padding + border, and an edge. Both tints are flat and
 * translucent — no stripes or pattern ever crosses the element's content — so text stays
 * legible on light and dark elements alike: over light content the wash darkens slightly
 * toward violet, over dark content it lifts slightly toward violet, and the contrast between
 * a glyph and its own background is scaled, never broken. The content box reads apart from
 * the band by tint strength alone. Hover is the lighter wash with a thinner edge; the
 * selection is stronger, with a solid accent edge.
 */
const PAINT: Record<Kind, { content: string; band: string; edge: string; halo: string }> = {
  hover: {
    content: `rgba(${ACCENT},.2)`,
    band: `rgba(${ACCENT},.1)`,
    edge: `inset 0 0 0 1.5px rgba(${ACCENT},.95)`,
    halo: '0 0 0 1px rgba(255,255,255,.9),0 0 0 2px rgba(17,19,24,.3)',
  },
  selected: {
    content: `rgba(${ACCENT},.32)`,
    band: `rgba(${ACCENT},.16)`,
    edge: `inset 0 0 0 2px rgb(${ACCENT})`,
    halo: '0 0 0 1px #fff,0 0 0 2.5px rgba(17,19,24,.45)',
  },
};

/**
 * Outlines, the label and the action pill live in a closed shadow root on a
 * capture-ignored host, fixed over the viewport. Only the pill takes pointer
 * input, and only from trusted events. A press stops propagating at the pill, so
 * the page's target and bubbling listeners never see it; a page listener in the
 * capture phase on `window`/`document` still observes the click retargeted to
 * the host (it cannot see inside the closed root, nor forge a trusted press).
 *
 * Hover redraws at most once per animation frame; a selection change draws at once.
 */
export function createOverlay(onAction: (action: OverlayAction) => void): Overlay {
  const host = document.createElement('div');
  host.setAttribute(CAPTURE_IGNORE_ATTRIBUTE, '');
  // `all: initial` keeps the page's inherited text styles out of the shadow tree.
  host.style.cssText =
    'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  const boxes = { hover: highlight('hover'), selected: highlight('selected') };
  const label = document.createElement('div');
  label.style.cssText = `position:absolute;display:none;font:500 11px/16px ${FONT};color:#fff;background-color:${INK};padding:2px 6px;border-radius:6px;box-shadow:0 0 0 1px rgba(255,255,255,.14);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:calc(100vw - ${2 * MARGIN}px);box-sizing:border-box`;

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

  root.append(boxes.hover.root, boxes.selected.root, label, pill);
  document.documentElement.append(host);
  const tracked: Record<Kind, Element | null> = { hover: null, selected: null };
  /** The focus's hint is the element's, not its size's: computed once per element. */
  let hinted: { el: Element; hint: string } | null = null;
  let frame = 0;
  /** The label names whichever target changed last: the hover, or a keyboard ↑/↓ walk. */
  let labelFor: Kind = 'hover';

  const place = () => {
    cancelFrame();
    // Read everything first, then write: one style/layout pass per frame.
    const geometry = {
      hover:
        tracked.hover && tracked.hover !== tracked.selected ? measure(tracked.hover) : null,
      selected: tracked.selected ? measure(tracked.selected) : null,
    };
    const vw = document.documentElement.clientWidth || innerWidth;
    const vh = document.documentElement.clientHeight || innerHeight;
    const onScreen = (r: DOMRect) =>
      r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
    const focus =
      labelFor === 'selected' ? (tracked.selected ?? tracked.hover) : (tracked.hover ?? tracked.selected);
    const focusRect =
      (focus === tracked.selected ? geometry.selected?.rect : geometry.hover?.rect) ?? null;
    let focusText = '';
    if (focus && focusRect && onScreen(focusRect)) {
      if (hinted?.el !== focus) hinted = { el: focus, hint: elementHint(focus, vw, focusRect.width) };
      focusText = targetLabel(focus, hinted.hint, focusRect.width, focusRect.height);
    }
    for (const kind of ['hover', 'selected'] as const) boxes[kind].draw(geometry[kind]);
    if (focus && focusRect && focusText) {
      const r = focusRect;
      label.textContent = focusText;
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
    const selectedRect = geometry.selected?.rect ?? null;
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
  const schedule = () => {
    if (frame) return;
    if (typeof requestAnimationFrame !== 'function') return place();
    frame = requestAnimationFrame(() => {
      frame = 0;
      place();
    });
  };
  const cancelFrame = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  addEventListener('scroll', schedule, true);
  addEventListener('resize', schedule);
  return {
    show(kind, el) {
      if (kind === 'hover') {
        // A pointer move inside the same element changes nothing to draw.
        if (tracked.hover === el) return;
        tracked.hover = el;
        if (el) labelFor = 'hover';
        schedule();
        return;
      }
      if (el && el !== tracked.selected) labelFor = 'selected';
      tracked.selected = el;
      place();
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
      cancelFrame();
      removeEventListener('scroll', schedule, true);
      removeEventListener('resize', schedule);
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

type Corner = readonly [number, number];
type Radii = readonly [Corner, Corner, Corner, Corner];

/** Where a target paints, measured once per draw: its border box, insets and corners. */
interface Geometry {
  rect: DOMRect;
  /** Border + padding per side, CSS px: the band between the border box and the content box. */
  inset: { top: number; right: number; bottom: number; left: number };
  /** Per corner `[rx, ry]` in CSS px, order top-left, top-right, bottom-right, bottom-left. */
  radii: Radii;
  /** The element's own `clip-path` when it can be replayed on a same-size box, else `''`. */
  clipPath: string;
}

function measure(el: Element): Geometry | null {
  if (!el.isConnected) return null;
  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const side = (s: 'Top' | 'Right' | 'Bottom' | 'Left') =>
    px(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) +
    px(cs.getPropertyValue(`padding-${s.toLowerCase()}`));
  const corner = (c: string): Corner => {
    const [h = '0', v = h] = cs.getPropertyValue(`border-${c}-radius`).trim().split(/\s+/);
    return [length(h, rect.width), length(v, rect.height)];
  };
  const clip = cs.getPropertyValue('clip-path').trim();
  return {
    rect,
    inset: { top: side('Top'), right: side('Right'), bottom: side('Bottom'), left: side('Left') },
    radii: [corner('top-left'), corner('top-right'), corner('bottom-right'), corner('bottom-left')],
    // A `url(#…)` names an SVG in the page, which the shadow tree cannot reach.
    clipPath: clip && clip !== 'none' && !clip.includes('url(') ? clip : '',
  };
}

/**
 * One target's paint: a box over the element's border box that follows its corners (and
 * its clip-path), holding the padding band, the content tint, and the edge on top.
 */
function highlight(kind: Kind) {
  const paint = PAINT[kind];
  const root = document.createElement('div');
  root.dataset.kind = kind;
  root.style.cssText = `position:absolute;display:none;box-sizing:border-box;overflow:hidden;box-shadow:${paint.halo}`;
  const band = document.createElement('div');
  band.dataset.part = 'padding';
  band.style.cssText = `position:absolute;inset:0;background-color:${paint.band}`;
  const content = document.createElement('div');
  content.dataset.part = 'content';
  content.style.cssText = `position:absolute;background-color:${paint.content}`;
  const edge = document.createElement('div');
  edge.dataset.part = 'edge';
  edge.style.cssText = `position:absolute;inset:0;border-radius:inherit;box-shadow:${paint.edge}`;
  root.append(band, content, edge);
  return {
    root,
    draw(g: Geometry | null) {
      if (!g) {
        root.style.display = 'none';
        return;
      }
      const { rect: r, inset: i, radii } = g;
      const w = Math.max(0, r.width - i.left - i.right);
      const h = Math.max(0, r.height - i.top - i.bottom);
      Object.assign(root.style, {
        display: 'block',
        left: `${r.x}px`,
        top: `${r.y}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
        borderRadius: radiusCss(radii),
        clipPath: g.clipPath,
      });
      const hasBand = i.top + i.right + i.bottom + i.left > 0;
      band.style.display = hasBand ? 'block' : 'none';
      // Even-odd: the border box minus the content box, so the two tints never stack.
      if (hasBand)
        band.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${i.left}px ${i.top}px, ${i.left}px ${i.top + h}px, ${i.left + w}px ${i.top + h}px, ${i.left + w}px ${i.top}px, ${i.left}px ${i.top}px)`;
      // The content box's corners are the border box's, pulled in by the band.
      const [tl, tr, br, bl] = radii;
      Object.assign(content.style, {
        left: `${i.left}px`,
        top: `${i.top}px`,
        width: `${w}px`,
        height: `${h}px`,
        borderRadius: radiusCss([
          [tl[0] - i.left, tl[1] - i.top],
          [tr[0] - i.right, tr[1] - i.top],
          [br[0] - i.right, br[1] - i.bottom],
          [bl[0] - i.left, bl[1] - i.bottom],
        ]),
      });
    },
  };
}

function radiusCss(radii: Radii): string {
  const n = (v: number) => `${Math.max(0, Math.round(v * 100) / 100)}px`;
  return `${radii.map(([x]) => n(x)).join(' ')} / ${radii.map(([, y]) => n(y)).join(' ')}`;
}

const px = (value: string) => parseFloat(value) || 0;
const length = (value: string, basis: number) =>
  value.endsWith('%') ? (px(value) / 100) * basis : px(value);

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, Math.max(min, max)));
