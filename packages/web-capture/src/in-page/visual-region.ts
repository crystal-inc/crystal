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

/** Put back every inline style `isolateVisualRegion` changed. Safe to call when it never ran. */
export function restoreVisualRegion({ savedKey }: { savedKey: string }): void {
  const state = globalThis as unknown as Record<string, unknown>;
  const saved = state[savedKey] as Map<Element, string | null> | undefined;
  saved?.forEach((style, el) => {
    if (style === null) el.removeAttribute('style');
    else el.setAttribute('style', style);
  });
  delete state[savedKey];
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
