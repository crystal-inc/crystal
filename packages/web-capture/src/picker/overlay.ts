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
 * The target's paint is the app's accent, the violet the canvas also uses for component
 * selection. It mirrors the product's light-theme `--accent: #7c5bf5`
 * (`packages/client/product/src/styles/index.css`): the picker runs inside pages Crystal does
 * not own and cannot read that stylesheet, so it carries this one copy, and
 * `picker-overlay.test.ts` holds the two equal. The page under it can be any colour, so the
 * tint alone never has to carry the target: a two-tone halo (white inside, ink outside) keeps
 * its edge readable on light, dark and colourful pages alike.
 */
export const PICKER_ACCENT = '124,91,245';
const ACCENT = PICKER_ACCENT;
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
const PAINT: Record<
  Kind,
  { content: string; band: string; edge: string; halo: string }
> = {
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
export function createOverlay(
  onAction: (action: OverlayAction) => void,
): Overlay {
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
  spinner.animate?.(
    [{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }],
    {
      duration: 700,
      iterations: Infinity,
    },
  );
  const actions = [
    button('Insert', 'insert'),
    button('Copy', 'copy'),
    button('✕', 'clear', 'Clear selection'),
  ];
  pill.append(spinner, ...actions);
  // Stop a press at the pill: the page's bubbling listeners never see it.
  for (const type of [
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'click',
    'dblclick',
    'auxclick',
  ])
    pill.addEventListener(type, (event) => event.stopPropagation());

  root.append(boxes.hover.root, boxes.selected.root, label, pill);
  document.documentElement.append(host);
  const tracked: Record<Kind, Element | null> = { hover: null, selected: null };
  /**
   * The focus's hint, kept while neither the element nor its width against the viewport has
   * changed: "whole section" and "icon" depend on both, so a resize recomputes it.
   */
  let hinted: { el: Element; vw: number; width: number; hint: string } | null =
    null;
  let frame = 0;
  /** The label names whichever target changed last: the hover, or a keyboard ↑/↓ walk. */
  let labelFor: Kind = 'hover';

  const place = () => {
    cancelFrame();
    // Read everything first, then write: one style/layout pass per frame.
    const geometry = {
      hover:
        tracked.hover && tracked.hover !== tracked.selected
          ? measure(tracked.hover)
          : null,
      selected: tracked.selected ? measure(tracked.selected) : null,
    };
    const vw = document.documentElement.clientWidth || innerWidth;
    const vh = document.documentElement.clientHeight || innerHeight;
    const onScreen = (r: DOMRect) =>
      r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
    const focus =
      labelFor === 'selected'
        ? (tracked.selected ?? tracked.hover)
        : (tracked.hover ?? tracked.selected);
    const focusRect =
      (focus === tracked.selected
        ? geometry.selected?.rect
        : geometry.hover?.rect) ?? null;
    let focusText = '';
    if (focus && focusRect && onScreen(focusRect)) {
      const width = Math.round(focusRect.width);
      if (hinted?.el !== focus || hinted.vw !== vw || hinted.width !== width)
        hinted = {
          el: focus,
          vw,
          width,
          hint: elementHint(focus, vw, focusRect.width),
        };
      focusText = targetLabel(
        focus,
        hinted.hint,
        focusRect.width,
        focusRect.height,
      );
    }
    for (const kind of ['hover', 'selected'] as const)
      boxes[kind].draw(geometry[kind]);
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

  function button(
    text: string,
    action: OverlayAction,
    name?: string,
  ): HTMLButtonElement {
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
      if (!event.isTrusted || el.disabled || (busy && action !== 'clear'))
        return;
      onAction(action);
    });
    return el;
  }
}

type Corner = readonly [number, number];
type Radii = readonly [Corner, Corner, Corner, Corner];
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * One ancestor that cuts the target's paint: its `overflow` (at its padding box, with its inner
 * corners) or its `clip-path` (at its border box).
 */
interface Clip {
  box: Box;
  /** Inner corners of an overflow clip on both axes; null when the clip has square corners. */
  radii: Radii | null;
  /** The ancestor's `clip-path`, when this entry is one; else `''` (an overflow clip). */
  clipPath: string;
}

/** Where a target paints, measured once per draw: its border box, insets, corners and clips. */
interface Geometry {
  rect: DOMRect;
  /** Border + padding per side, CSS px: the band between the border box and the content box. */
  inset: { top: number; right: number; bottom: number; left: number };
  /** Per corner `[rx, ry]` in CSS px, order top-left, top-right, bottom-right, bottom-left. */
  radii: Radii;
  /** The element's own `clip-path` when it can be replayed on a same-size box, else `''`. */
  clipPath: string;
  /** The ancestors that cut its paint, outermost first. */
  clips: Clip[];
  /** What is left of its box once they have: the outline the edge and halo trace. */
  painted: { box: Box; radii: Radii } | null;
}

function measure(el: Element): Geometry | null {
  if (!el.isConnected) return null;
  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const side = (s: 'Top' | 'Right' | 'Bottom' | 'Left') =>
    px(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) +
    px(cs.getPropertyValue(`padding-${s.toLowerCase()}`));
  const radii = cornerRadii(cs, rect);
  const clips = clippingAncestors(el, cs);
  return {
    rect,
    inset: {
      top: side('Top'),
      right: side('Right'),
      bottom: side('Bottom'),
      left: side('Left'),
    },
    radii,
    clipPath: replayableClipPath(cs),
    clips,
    painted: paintedOutline(rect, radii, clips),
  };
}

function cornerRadii(cs: CSSStyleDeclaration, box: Box): Radii {
  const corner = (c: string): Corner => {
    const [h = '0', v = h] = cs
      .getPropertyValue(`border-${c}-radius`)
      .trim()
      .split(/\s+/);
    return [length(h, box.width), length(v, box.height)];
  };
  return [
    corner('top-left'),
    corner('top-right'),
    corner('bottom-right'),
    corner('bottom-left'),
  ];
}

/** A `clip-path` a same-size box can replay; a `url(#…)` names an SVG the shadow tree cannot reach. */
function replayableClipPath(cs: CSSStyleDeclaration): string {
  const clip = cs.getPropertyValue('clip-path').trim();
  return clip && clip !== 'none' && !clip.includes('url(') ? clip : '';
}

const isSet = (value: string) =>
  !!value && value !== 'none' && value !== 'auto';

/**
 * The ancestors whose `overflow` or `clip-path` cut `el`'s paint, outermost first. Only the
 * containing-block chain counts: an absolutely positioned element escapes the overflow of a
 * non-positioned ancestor, and a fixed one every ancestor but one that holds fixed descendants
 * (a transform, perspective, filter or layout/paint containment). Each counted ancestor then
 * passes on its own position for the rest of the walk.
 */
function clippingAncestors(el: Element, own: CSSStyleDeclaration): Clip[] {
  const clips: Clip[] = [];
  const html = document.documentElement;
  let position = own.position || 'static';
  for (let node = parentOf(el); node && node !== html; node = parentOf(node)) {
    const cs = getComputedStyle(node);
    const holdsFixed =
      isSet(cs.transform) ||
      isSet(cs.perspective) ||
      isSet(cs.filter) ||
      /layout|paint|strict|content/.test(cs.contain) ||
      /transform|perspective|filter/.test(cs.willChange);
    const nodePosition = cs.position || 'static';
    if (position === 'fixed' && !holdsFixed) continue;
    if (position === 'absolute' && nodePosition === 'static' && !holdsFixed)
      continue;
    position = nodePosition;
    const box = node.getBoundingClientRect();
    const clipPath = replayableClipPath(cs);
    if (clipPath)
      clips.push({
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
        radii: null,
        clipPath,
      });
    // The body's overflow belongs to the viewport while the root's is visible.
    if (
      node === document.body &&
      overflowOf(getComputedStyle(html)).every((axis) => !axis)
    )
      continue;
    const [clipX, clipY] = overflowOf(cs);
    const paintContained = /paint|strict|content/.test(cs.contain);
    if (!clipX && !clipY && !paintContained) continue;
    const border = (s: string) => px(cs.getPropertyValue(`border-${s}-width`));
    const [top, right, bottom, left] = [
      border('top'),
      border('right'),
      border('bottom'),
      border('left'),
    ];
    const both = (clipX && clipY) || paintContained;
    // An axis left visible does not cut: the clip reaches far past the viewport along it.
    const far = 1e5;
    const padding: Box = {
      x: both || clipX ? box.x + left : -far,
      y: both || clipY ? box.y + top : -far,
      width: both || clipX ? Math.max(0, box.width - left - right) : 2 * far,
      height: both || clipY ? Math.max(0, box.height - top - bottom) : 2 * far,
    };
    const [tl, tr, br, bl] = cornerRadii(cs, box);
    const inner: Radii = [
      [tl[0] - left, tl[1] - top],
      [tr[0] - right, tr[1] - top],
      [br[0] - right, br[1] - bottom],
      [bl[0] - left, bl[1] - bottom],
    ];
    const rounded = inner.some(([x, y]) => x > 0 && y > 0);
    clips.push({
      box: padding,
      radii: both && rounded ? inner : null,
      clipPath: '',
    });
  }
  return clips.reverse();
}

/** `[clipsX, clipsY]`: an axis whose overflow is anything but visible cuts the content. */
function overflowOf(cs: CSSStyleDeclaration): [boolean, boolean] {
  const axis = (value: string) =>
    (value || cs.overflow || 'visible') !== 'visible';
  return [axis(cs.overflowX), axis(cs.overflowY)];
}

/** The flat-tree parent: a slot it is assigned to, its parent, or its shadow root's host. */
function parentOf(node: Element): Element | null {
  return (
    node.assignedSlot ??
    node.parentElement ??
    ((node.getRootNode() as ShadowRoot | Document) instanceof ShadowRoot
      ? (node.getRootNode() as ShadowRoot).host
      : null)
  );
}

/**
 * The target's box cut by every clip, with the corners that box shows: a corner the cut box
 * shares with the element keeps the element's rounding, one it shares with a rounded clip takes
 * that clip's (the rounder wins). Null when nothing of the box is left.
 */
function paintedOutline(
  rect: Box,
  radii: Radii,
  clips: readonly Clip[],
): Geometry['painted'] {
  let [x0, y0, x1, y1] = [
    rect.x,
    rect.y,
    rect.x + rect.width,
    rect.y + rect.height,
  ];
  for (const { box } of clips) {
    x0 = Math.max(x0, box.x);
    y0 = Math.max(y0, box.y);
    x1 = Math.min(x1, box.x + box.width);
    y1 = Math.min(y1, box.y + box.height);
  }
  if (x1 <= x0 || y1 <= y0) return null;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  const cornersOf = (b: Box): Corner[] => [
    [b.x, b.y],
    [b.x + b.width, b.y],
    [b.x + b.width, b.y + b.height],
    [b.x, b.y + b.height],
  ];
  const cut = cornersOf({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  const shaped = [
    { corners: cornersOf(rect), radii },
    ...clips.flatMap((clip) =>
      clip.radii ? [{ corners: cornersOf(clip.box), radii: clip.radii }] : [],
    ),
  ];
  const outline = cut.map(([cx, cy], index): Corner => {
    let rounding: Corner = [0, 0];
    for (const { corners, radii: r } of shaped) {
      const [sx, sy] = corners[index]!;
      if (near(cx, sx) && near(cy, sy))
        rounding = [
          Math.max(rounding[0], r[index]![0]),
          Math.max(rounding[1], r[index]![1]),
        ];
    }
    return rounding;
  });
  return {
    box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
    radii: outline as unknown as Radii,
  };
}

/**
 * One target's paint. The FILL — the padding band and the content tint over the element's
 * border box, following its corners and its own clip-path — is nested in one container per
 * clipping ancestor, so it is cut where the page cuts the element. The EDGE and the two-tone
 * halo trace the painted outline instead, as a sibling outside those containers: an edge drawn
 * on the fill would be cut away along a rounded ancestor's corners, and a halo on a clip-path'd
 * box would be clipped by it.
 */
function highlight(kind: Kind) {
  const paint = PAINT[kind];
  const root = document.createElement('div');
  root.dataset.kind = kind;
  root.style.cssText = 'position:absolute;left:0;top:0;display:none';
  const fill = document.createElement('div');
  fill.dataset.part = 'box';
  fill.style.cssText =
    'position:absolute;box-sizing:border-box;overflow:hidden';
  const band = document.createElement('div');
  band.dataset.part = 'padding';
  band.style.cssText = `position:absolute;inset:0;background-color:${paint.band}`;
  const content = document.createElement('div');
  content.dataset.part = 'content';
  content.style.cssText = `position:absolute;background-color:${paint.content}`;
  fill.append(band, content);
  const edge = document.createElement('div');
  edge.dataset.part = 'edge';
  edge.style.cssText = `position:absolute;box-sizing:border-box;box-shadow:${paint.edge},${paint.halo}`;
  /** The clip containers, outermost first; the fill sits in the last. */
  const clips: HTMLElement[] = [];
  root.append(fill, edge);
  return {
    root,
    draw(g: Geometry | null) {
      if (!g) {
        root.style.display = 'none';
        fill.style.display = 'none';
        return;
      }
      root.style.display = 'block';
      // The chain is rebuilt only when its depth changes; a move just restyles it.
      if (clips.length !== g.clips.length) {
        for (const clip of clips.splice(0)) clip.remove();
        let parent: HTMLElement = root;
        for (let index = 0; index < g.clips.length; index++) {
          const clip = document.createElement('div');
          clip.dataset.part = 'clip';
          clip.style.cssText = 'position:absolute;box-sizing:border-box';
          parent.append(clip);
          clips.push(clip);
          parent = clip;
        }
        parent.append(fill);
        root.append(edge);
      }
      let origin = { x: 0, y: 0 };
      g.clips.forEach((clip, index) => {
        Object.assign(clips[index]!.style, {
          left: `${clip.box.x - origin.x}px`,
          top: `${clip.box.y - origin.y}px`,
          width: `${clip.box.width}px`,
          height: `${clip.box.height}px`,
          overflow: clip.clipPath ? '' : 'hidden',
          clipPath: clip.clipPath,
          borderRadius: clip.radii ? radiusCss(clip.radii) : '',
        });
        origin = clip.box;
      });
      const { rect: r, inset: i, radii } = g;
      const w = Math.max(0, r.width - i.left - i.right);
      const h = Math.max(0, r.height - i.top - i.bottom);
      Object.assign(fill.style, {
        display: 'block',
        left: `${r.x - origin.x}px`,
        top: `${r.y - origin.y}px`,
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
      const painted = g.painted;
      edge.style.display = painted ? 'block' : 'none';
      if (painted)
        Object.assign(edge.style, {
          left: `${painted.box.x}px`,
          top: `${painted.box.y}px`,
          width: `${painted.box.width}px`,
          height: `${painted.box.height}px`,
          borderRadius: radiusCss(painted.radii),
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
