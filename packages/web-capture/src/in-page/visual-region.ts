/** Self-contained: hosts serialize these closures with fn.toString(). No runtime imports. */

export interface IsolateVisualRegionArgs {
  /** The snapshot's element table; `globalThis[stateKey][index]` is the region's element. */
  stateKey: string;
  index: number;
  /** Where the original inline styles are kept until `restoreVisualRegion`. */
  savedKey: string;
  /** Hide the element's foreground (text, children, border, shadow) and keep only its background. */
  backgroundOnly: boolean;
}

/**
 * Isolate one source region for unsupported paint/content. Layout stays intact: siblings are
 * hidden, ancestor paints, clipping and opacity are neutralized, and a background-only capture
 * hides the foreground. The editable tree already carries the element's opacity, blend mode,
 * ancestor clipping and affine transform, so none of them may also be baked into the pixels.
 *
 * Only for a page nobody is looking at (a headless or hidden capture page): it restyles the DOM
 * until `restoreVisualRegion` runs, which the host must call even when its pixel grab fails.
 */
export function isolateVisualRegion({
  stateKey,
  savedKey,
  index,
  backgroundOnly,
}: IsolateVisualRegionArgs): void {
  const state = globalThis as unknown as Record<string, unknown>;
  const elements = state[stateKey] as (HTMLElement | null)[] | undefined;
  const target = elements?.[index];
  if (!target) throw new Error('Source element is unavailable');
  const saved = new Map<HTMLElement, string | null>();
  state[savedKey] = saved;
  const set = (el: HTMLElement, properties: Record<string, string>) => {
    if (!saved.has(el)) saved.set(el, el.getAttribute('style'));
    for (const [name, value] of Object.entries(properties))
      el.style.setProperty(name, value, 'important');
  };
  // Opacity is represented in the editable tree; it must not also be baked into the pixels.
  set(target, {
    opacity: '1',
    'mix-blend-mode': 'normal',
    visibility: 'visible',
  });
  if (backgroundOnly) {
    const cs = getComputedStyle(target);
    set(target, {
      'background-image': cs.backgroundImage,
      'background-color': cs.backgroundColor,
      color: 'transparent',
      'text-shadow': 'none',
      filter: 'none',
      'backdrop-filter': 'none',
      'box-shadow': 'none',
      'border-color': 'transparent',
      'border-radius': '0',
    });
    const children = target.shadowRoot?.children ?? target.children;
    for (const child of Array.from(children))
      set(child as HTMLElement, { visibility: 'hidden' });
  }
  const ancestors = new Set<Element>([target]);
  let branch: Element = target;
  for (;;) {
    const parent: Element | null =
      branch.parentElement ??
      (branch.getRootNode() instanceof ShadowRoot
        ? (branch.getRootNode() as ShadowRoot).host
        : null);
    if (!parent) break;
    ancestors.add(parent);
    for (const sibling of Array.from(
      branch.parentElement?.children ??
        (branch.getRootNode() as ShadowRoot).children ??
        [],
    ))
      if (sibling !== branch)
        set(sibling as HTMLElement, { visibility: 'hidden' });
    set(parent as HTMLElement, {
      'background-color': 'transparent',
      'background-image': 'none',
      'border-color': 'transparent',
      'box-shadow': 'none',
      // Ancestor clipping is represented by the editable hierarchy.
      // Isolate the whole local raster, including pixels outside it.
      overflow: 'visible',
      'clip-path': 'none',
      opacity: '1',
      'mix-blend-mode': 'normal',
    });
    branch = parent;
  }
  // The target's affine transform lives in the editable image node.
  // Descendant transforms are part of its pixels and must remain intact.
  for (const transformed of (state[`${stateKey}_transforms`] as
    | HTMLElement[]
    | undefined) ?? [])
    if (ancestors.has(transformed))
      set(transformed, {
        transform: 'matrix(1,0,0,1,0,0)',
        transition: 'none',
        rotate: 'none',
        scale: 'none',
        translate: 'none',
      });
}

export interface ShiftVisualRegionArgs {
  stateKey: string;
  index: number;
  /** The `savedKey` the region was isolated under. */
  savedKey: string;
  /** CSS px to move the region by from where it is laid out; `0, 0` puts it back. */
  dx: number;
  dy: number;
}

/**
 * Moves an isolated region `dx, dy` CSS px from where it is laid out, without scrolling, so a
 * host that can only photograph its viewport can bring any part of the region under it.
 * Answers whether the region now sits exactly there with its own layout unchanged; on `false`
 * nothing is moved and the host must bring the region into view some other way.
 *
 * The offset is composed onto the region element's own `translate` (as isolation left it), so it
 * goes back with every other inline style in `restoreVisualRegion`, on every path. Only the
 * region's subtree moves, and it is the only thing the isolated page paints. A translate makes
 * the element the containing block of its out-of-flow descendants, though: one positioned
 * against an ancestor or the viewport (`absolute` under a static region, `fixed`) would be laid
 * out differently while photographed. So the first shift measures the region and every rendered
 * `absolute`/`fixed` descendant (shadow trees included) before and after, and refuses unless all
 * moved by exactly the offset at the same size. The before/after layouts happen inside this one
 * task, so a refused shift is never rendered and no ResizeObserver sees it. Self-contained.
 */
export function shiftVisualRegion({
  stateKey,
  index,
  savedKey,
  dx,
  dy,
}: ShiftVisualRegionArgs): boolean {
  const state = globalThis as unknown as Record<string, unknown>;
  const target = (state[stateKey] as (HTMLElement | null)[] | undefined)?.[
    index
  ];
  const saved = state[savedKey] as Map<HTMLElement, string | null> | undefined;
  if (!target || !saved) throw new Error('Source element is unavailable');
  interface Shift {
    translate: [string, string];
    transition: [string, string];
    base: string[];
    neutral: boolean | null;
  }
  const shiftKey = `${savedKey}_shift`;
  const declared = (name: string): [string, string] => [
    target.style.getPropertyValue(name),
    target.style.getPropertyPriority(name),
  ];
  let found = state[shiftKey] as Shift | undefined;
  if (!found) {
    if (!saved.has(target)) saved.set(target, target.getAttribute('style'));
    const parts: string[] = [];
    let depth = 0;
    let part = '';
    for (const char of getComputedStyle(target).translate) {
      if (char === ' ' && depth === 0) {
        parts.push(part);
        part = '';
        continue;
      }
      if (char === '(') depth++;
      if (char === ')') depth--;
      part += char;
    }
    if (part && part !== 'none') parts.push(part);
    found = {
      translate: declared('translate'),
      transition: declared('transition'),
      base: parts,
      neutral: null,
    };
    state[shiftKey] = found;
  }
  const shift = found;
  const put = (name: string, [value, priority]: [string, string]) =>
    value
      ? target.style.setProperty(name, value, priority)
      : target.style.removeProperty(name);
  const settle = () => {
    put('translate', shift.translate);
    // Committed before the page's transition returns, so nothing animates back.
    void getComputedStyle(target).translate;
    put('transition', shift.transition);
  };
  const [tx = '0px', ty = '0px', tz] = shift.base;
  const move = () => {
    target.style.setProperty('transition', 'none', 'important');
    target.style.setProperty(
      'translate',
      `calc(${tx} + ${dx}px) calc(${ty} + ${dy}px)${tz ? ` ${tz}` : ''}`,
      'important',
    );
  };
  if (dx === 0 && dy === 0) {
    settle();
    return true;
  }
  const x = scrollX;
  const y = scrollY;
  if (shift.neutral === null) {
    const probes: Element[] = [target];
    const visit = (root: Element | ShadowRoot) => {
      for (const el of Array.from(root.children)) {
        const position = getComputedStyle(el).position;
        if (
          (position === 'absolute' || position === 'fixed') &&
          el.getClientRects().length > 0
        )
          probes.push(el);
        if (el.shadowRoot) visit(el.shadowRoot);
        visit(el);
      }
    };
    if (target.shadowRoot) visit(target.shadowRoot);
    visit(target);
    settle();
    const before = probes.map((el) => el.getBoundingClientRect());
    move();
    const near = (a: number, b: number) => Math.abs(a - b) <= 0.05;
    shift.neutral = probes.every((el, at) => {
      const was = before[at]!;
      const now = el.getBoundingClientRect();
      return (
        near(now.x - was.x, dx) &&
        near(now.y - was.y, dy) &&
        near(now.width, was.width) &&
        near(now.height, was.height)
      );
    });
  } else move();
  if (!shift.neutral || scrollX !== x || scrollY !== y) {
    settle();
    return false;
  }
  return true;
}

/**
 * Put back every inline style `isolateVisualRegion` (and `shiftVisualRegion`) changed. Safe to
 * call when it never ran. Values go back with transitions held off and are committed before the
 * page's own `transition` returns, so an element whose page transitions its `translate` or
 * `transform` does not animate back from the isolated or shifted state.
 */
export function restoreVisualRegion({ savedKey }: { savedKey: string }): void {
  const state = globalThis as unknown as Record<string, unknown>;
  const saved = state[savedKey] as Map<Element, string | null> | undefined;
  delete state[savedKey];
  delete state[`${savedKey}_shift`];
  if (!saved) return;
  const put = (el: Element, style: string | null) => {
    if (style !== null) return el.setAttribute('style', style);
    // WebKit serializes the attribute from the inline declarations lazily; without this read
    // it can leave an empty `style=""` behind (measured with browser_probe).
    el.getAttribute('style');
    el.removeAttribute('style');
  };
  saved.forEach((style, el) => {
    put(el, style);
    (el as HTMLElement).style?.setProperty('transition', 'none', 'important');
  });
  saved.forEach((_style, el) => getComputedStyle(el).translate);
  saved.forEach((style, el) => put(el, style));
}

export interface VisualRegionClip {
  /** The part of the region that lies inside the document, in document CSS px. */
  clip: { x: number; y: number; width: number; height: number };
  /**
   * CSS px of the region left of / above the document origin. Hosts pad their raster by these
   * with transparent pixels so the remaining source is never stretched across the full box.
   */
  padLeft: number;
  padTop: number;
}

/**
 * Frames a region's document rect for a pixel grab: pixels before the document origin cannot be
 * captured, so they are cut from the clip and returned as padding. `null` when nothing remains.
 */
export function visualRegionClip(rect: {
  x: number;
  y: number;
  width: number;
  height: number;
}): VisualRegionClip | null {
  const clip = {
    x: Math.max(0, rect.x),
    y: Math.max(0, rect.y),
    width: rect.width - Math.max(0, -rect.x),
    height: rect.height - Math.max(0, -rect.y),
  };
  if (!(clip.width > 0 && clip.height > 0)) return null;
  return {
    clip,
    padLeft: Math.ceil(Math.max(0, -rect.x)),
    padTop: Math.ceil(Math.max(0, -rect.y)),
  };
}
