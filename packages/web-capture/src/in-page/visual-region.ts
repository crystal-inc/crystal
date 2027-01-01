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
 * hidden, ancestor paints, clipping, masks and opacity are neutralized, and a background-only capture
 * hides the foreground. The editable tree already carries the element's opacity, blend mode,
 * ancestor clipping and affine transform, so none of them may also be baked into the pixels.
 *
 * Only for a page nobody is looking at (a headless or hidden capture page): it restyles the DOM
 * until `restoreVisualRegion` runs, which the host must call even when its pixel grab fails.
 * Returns the document-space movement caused by unclipping, after affine neutralization.
 * Hosts rebase their pixel source by this offset without changing the editable image's box.
 *
 * A held animation of a neutralized transform has its transform keyframes taken off until the
 * restore, so the pixels never depend on what the element's compositor layer showed before.
 */
export function isolateVisualRegion({
  stateKey,
  savedKey,
  index,
  backgroundOnly,
}: IsolateVisualRegionArgs): { x: number; y: number } {
  const state = globalThis as unknown as Record<string, unknown>;
  const elements = state[stateKey] as (HTMLElement | null)[] | undefined;
  const target = elements?.[index];
  if (!target) throw new Error('Source element is unavailable');
  const saved = new Map<HTMLElement, string | null>();
  state[savedKey] = saved;
  const scrolls = new Map<HTMLElement, { x: number; y: number }>();
  state[`${savedKey}_scrolls`] = scrolls;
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
      'clip-path': 'none',
      'mask-image': 'none',
      opacity: '1',
      'mix-blend-mode': 'normal',
    });
    branch = parent;
  }
  // The target's affine transform lives in the editable image node.
  // Descendant transforms are part of its pixels and must remain intact.
  // A held (paused) animation of a neutralized transform still keeps its element on a
  // compositor layer, and that layer's raster keeps the subpixel phase of whatever the layer
  // showed before: two photographs of one pose could differ. Its transform keyframes are taken
  // off for the photograph — its time and play state stay — and put back by the restore.
  const TRANSFORM_PROPERTIES = ['transform', 'translate', 'rotate', 'scale'];
  const keyframes: [KeyframeEffect, Keyframe[]][] = [];
  state[`${savedKey}_keyframes`] = keyframes;
  for (const transformed of (state[`${stateKey}_transforms`] as
    HTMLElement[] | undefined) ?? [])
    if (ancestors.has(transformed)) {
      set(transformed, {
        transform: 'matrix(1,0,0,1,0,0)',
        transition: 'none',
        rotate: 'none',
        scale: 'none',
        translate: 'none',
      });
      for (const animation of transformed.getAnimations()) {
        const effect = animation.effect;
        if (
          !(effect instanceof KeyframeEffect) ||
          effect.target !== transformed
        )
          continue;
        // An engine may refuse keyframes it printed itself. The keyframes restore gives back are
        // set first, exactly as restore will set them: an animation whose own keyframes are refused
        // is left as it was (the photo loses only its determinism), so the transform is never taken
        // off an animation that could not be given it back. Recorded only once it was changed.
        try {
          const printed = effect.getKeyframes();
          if (
            !printed.some((frame) =>
              TRANSFORM_PROPERTIES.some((name) => name in frame),
            )
          )
            continue;
          const frames = printed.map((frame) => {
            const { computedOffset: _computed, ...kept } = frame as Keyframe & {
              computedOffset?: number;
            };
            return kept as Keyframe;
          });
          effect.setKeyframes(frames);
          effect.setKeyframes(
            frames.map((frame) => {
              const kept: Keyframe = {};
              for (const [name, value] of Object.entries(frame))
                if (!TRANSFORM_PROPERTIES.includes(name))
                  kept[name] = value as string;
              return kept;
            }),
          );
          keyframes.push([effect, frames]);
        } catch {
          continue;
        }
      }
    }
  // Match the snapshot's neutralized affine coordinate space before unclipping.
  // Overflow changes can discard an ancestor's scroll offset; those pixels then
  // move even though the region's editable geometry must stay where it was.
  const before = target.getBoundingClientRect();
  const origin = { x: before.x + scrollX, y: before.y + scrollY };
  for (const ancestor of ancestors) {
    if (ancestor === target) continue;
    const el = ancestor as HTMLElement;
    if (el.scrollLeft || el.scrollTop)
      scrolls.set(el, { x: el.scrollLeft, y: el.scrollTop });
    // The editable hierarchy already clips; photograph the whole local image.
    set(el, { overflow: 'visible' });
  }
  const after = target.getBoundingClientRect();
  return { x: after.x + scrollX - origin.x, y: after.y + scrollY - origin.y };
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
 * task, so a refused shift is never rendered and no ResizeObserver sees it.
 *
 * What cannot be measured is decided from computed styles, as isolation left them, and refused:
 * a `::before`/`::after` that is `absolute` or `fixed` with no containing block between it and
 * the region (inclusive); a negative `z-index` (element or pseudo) with no stacking context
 * between it and the region: the translate would make the region one and paint it over the
 * region's background; and a `fixed` background anywhere in the region, which a transform turns
 * into `scroll`. Self-contained.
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
    settle();
    const probes: Element[] = [target];
    // A translate makes the region a containing block (of `absolute` descendants when it is not
    // positioned, of `fixed` ones always) and a stacking context. Out-of-flow elements are
    // measured below; what cannot be measured (a pseudo-element's box, the paint order) is
    // decided from the computed styles of the region as isolation left it.
    const style = (el: Element, pseudo?: string) =>
      getComputedStyle(el, pseudo);
    const some = (value: string, words: readonly string[]) =>
      value.split(/[\s,]+/).some((word) => words.includes(word));
    const changed = (value: string | undefined, none: string) =>
      value !== undefined && value !== '' && value !== none;
    /** Contains `fixed` (and so `absolute`) descendants without being positioned. */
    const containsFixed = (cs: CSSStyleDeclaration) =>
      changed(cs.transform, 'none') ||
      changed(cs.translate, 'none') ||
      changed(cs.rotate, 'none') ||
      changed(cs.scale, 'none') ||
      changed(cs.perspective, 'none') ||
      changed(cs.filter, 'none') ||
      changed(cs.backdropFilter, 'none') ||
      changed(
        (cs as unknown as Record<string, string>).webkitBackdropFilter,
        'none',
      ) ||
      some(cs.contain, ['layout', 'paint', 'strict', 'content']) ||
      some(cs.containerType ?? '', ['size', 'inline-size']) ||
      some(cs.contentVisibility ?? '', ['auto', 'hidden']) ||
      some(cs.willChange, [
        'transform',
        'translate',
        'rotate',
        'scale',
        'perspective',
        'filter',
        'backdrop-filter',
        'contain',
      ]);
    const containsAbsolute = (cs: CSSStyleDeclaration) =>
      cs.position !== 'static' || containsFixed(cs);
    const zIndexApplies = (cs: CSSStyleDeclaration, parent: Element | null) =>
      cs.position !== 'static' ||
      (parent !== null && /(^|-)(flex|grid)$/.test(style(parent).display));
    /** Forms a stacking context; `parent` is its box parent, for the flex/grid item rule. */
    const stacks = (cs: CSSStyleDeclaration, parent: Element | null) =>
      cs.position === 'fixed' ||
      cs.position === 'sticky' ||
      (cs.zIndex !== 'auto' && zIndexApplies(cs, parent)) ||
      Number(cs.opacity) < 1 ||
      changed(cs.mixBlendMode, 'normal') ||
      cs.isolation === 'isolate' ||
      changed(cs.clipPath, 'none') ||
      changed(cs.maskImage, 'none') ||
      changed(
        (cs as unknown as Record<string, string>).webkitMaskImage,
        'none',
      ) ||
      changed(
        (cs as unknown as Record<string, string>).viewTransitionName,
        'none',
      ) ||
      containsFixed(cs) ||
      some(cs.willChange, [
        'opacity',
        'mix-blend-mode',
        'isolation',
        'clip-path',
        'mask',
        'mask-image',
      ]);
    const negative = (cs: CSSStyleDeclaration, parent: Element | null) =>
      cs.zIndex !== 'auto' &&
      Number(cs.zIndex) < 0 &&
      zIndexApplies(cs, parent);
    /**
     * Inside the region: does some element from the region down to here already contain an
     * `absolute` / a `fixed` box, or already stack its descendants? A box whose answer is no is
     * re-parented onto the region by the translate.
     */
    interface Inside {
      absolute: boolean;
      fixed: boolean;
      stacked: boolean;
    }
    const fixedBackground = (cs: CSSStyleDeclaration) =>
      some(cs.backgroundAttachment, ['fixed']);
    /** Whether `el` (with `inside` describing its ancestors in the region) keeps its paint. */
    const keeps = (el: Element, own: CSSStyleDeclaration, inside: Inside) => {
      if (fixedBackground(own)) return false;
      for (const pseudo of ['::before', '::after']) {
        const cs = style(el, pseudo);
        if (
          cs.display === 'none' ||
          cs.content === 'none' ||
          cs.content === 'normal'
        )
          continue;
        if (fixedBackground(cs)) return false;
        if (cs.position === 'absolute' && !inside.absolute) return false;
        if (cs.position === 'fixed' && !inside.fixed) return false;
        if (negative(cs, el) && !inside.stacked) return false;
      }
      return true;
    };
    const within = (
      cs: CSSStyleDeclaration,
      parent: Element | null,
      inside: Inside,
    ) => ({
      absolute: inside.absolute || containsAbsolute(cs),
      fixed: inside.fixed || containsFixed(cs),
      stacked: inside.stacked || stacks(cs, parent),
    });
    const visit = (
      root: Element | ShadowRoot,
      parent: Element,
      inside: Inside,
    ): boolean => {
      for (const el of Array.from(root.children)) {
        const cs = style(el);
        // Nothing under `display: none` is rendered, pseudo-elements included.
        if (cs.display === 'none') continue;
        if (negative(cs, parent) && !inside.stacked) return false;
        if (
          (cs.position === 'absolute' || cs.position === 'fixed') &&
          el.getClientRects().length > 0
        )
          probes.push(el);
        const own = within(cs, parent, inside);
        if (!keeps(el, cs, own)) return false;
        if (el.shadowRoot && !visit(el.shadowRoot, el, own)) return false;
        if (!visit(el, el, own)) return false;
      }
      return true;
    };
    const cs = style(target);
    const inside = within(cs, target.parentElement, {
      absolute: false,
      fixed: false,
      stacked: false,
    });
    const keepsPaint =
      keeps(target, cs, inside) &&
      (!target.shadowRoot || visit(target.shadowRoot, target, inside)) &&
      visit(target, target, inside);
    if (keepsPaint) {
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
    } else shift.neutral = false;
  } else if (shift.neutral) move();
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
  const scrolls = state[`${savedKey}_scrolls`] as
    Map<HTMLElement, { x: number; y: number }> | undefined;
  const keyframes = state[`${savedKey}_keyframes`] as
    [KeyframeEffect, Keyframe[]][] | undefined;
  delete state[savedKey];
  delete state[`${savedKey}_shift`];
  delete state[`${savedKey}_scrolls`];
  delete state[`${savedKey}_keyframes`];
  // the keyframes isolation set and saw accepted before it took the transform off; one an engine
  // still refuses must not keep the styles from returning
  for (const [effect, frames] of keyframes ?? [])
    try {
      effect.setKeyframes(frames);
    } catch {
      continue;
    }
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
  scrolls?.forEach(({ x, y }, el) => {
    el.style.setProperty('scroll-behavior', 'auto', 'important');
    el.scrollLeft = x;
    el.scrollTop = y;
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
