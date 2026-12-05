import type { CaptureHost } from '../capture-host';
import type { CapturePinnedRange } from './scroll-regions';

/** How much of each sticky story's scroll distance its track gave up. */
export interface CollapsedScrollTracks {
  /** Removed px per story owner's source key. */
  readonly removed: ReadonlyMap<number, number>;
  readonly total: number;
  /** The document's height once collapsed; 0 when nothing was. */
  readonly height: number;
}

/**
 * Take the scroll distance out of every sticky story's track before the page
 * is measured, whatever the page made it of (a tall height, a min-height, an
 * empty spacer or pseudo-element): the track is given its height less that
 * distance, and the browser lays everything after it out again. A track with
 * something painted in that band (it is content scrolling past the story, not
 * room) is left as it was, as is one whose band anything outside it paints into, or
 * below which an `absolute` box would not move up with the rest of the page.
 * `restoreScrollTracksInPage` puts every style back.
 *
 * Self-contained: hosts serialize it.
 */
export function collapseScrollTracksInPage(input: {
  stateKey: string;
  ranges: { rootKey: string; travel: number }[];
}): { tracks: { rootKey: string; removed: number }[]; height: number } {
  const state = globalThis as unknown as Record<string, unknown>;
  const restores: (() => void)[] = [];
  state[`${input.stateKey}_collapsedTracks`] = restores;
  const out: { rootKey: string; removed: number }[] = [];
  const collapsedTracks: HTMLElement[] = [];
  const visible = (color: string) =>
    color !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(color);
  const shown = (cs: CSSStyleDeclaration) =>
    cs.display !== 'none' &&
    cs.visibility === 'visible' &&
    Number(cs.opacity) !== 0;
  const boxPaints = (cs: CSSStyleDeclaration): boolean =>
    visible(cs.backgroundColor) ||
    cs.backgroundImage !== 'none' ||
    cs.boxShadow !== 'none' ||
    (cs.outlineStyle !== 'none' &&
      parseFloat(cs.outlineWidth) > 0 &&
      visible(cs.outlineColor)) ||
    ['top', 'right', 'bottom', 'left'].some(
      (side) =>
        parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 &&
        visible(cs.getPropertyValue(`border-${side}-color`)),
    );
  const generatedPaints = (el: Element): boolean =>
    (['::before', '::after'] as const).some((pseudo) => {
      const cs = getComputedStyle(el, pseudo);
      if (['none', 'normal'].includes(cs.content) || !shown(cs)) return false;
      const text = !/^(["'])\1$/.test(cs.content);
      return (text && visible(cs.color)) || boxPaints(cs);
    });
  const paints = (el: Element): boolean => {
    const cs = getComputedStyle(el);
    if (generatedPaints(el)) return true;
    if (cs.visibility !== 'visible' || Number(cs.opacity) === 0) return false;
    if (
      [
        'IMG',
        'SVG',
        'CANVAS',
        'VIDEO',
        'svg',
        'PICTURE',
        'IFRAME',
        'EMBED',
        'OBJECT',
        'INPUT',
        'TEXTAREA',
        'SELECT',
        'BUTTON',
      ].includes(el.tagName)
    )
      return true;
    if (boxPaints(cs)) return true;
    return [...el.childNodes].some(
      (child) =>
        child.nodeType === Node.TEXT_NODE &&
        (child.textContent ?? '').trim() !== '' &&
        visible(cs.color),
    );
  };
  for (const { rootKey, travel } of input.ranges) {
    if (!(travel > 0)) continue;
    const owner = state[rootKey];
    if (!(owner instanceof HTMLElement)) continue;
    // A fixed owner takes no room in its track; one pinned by its bottom edge sits below its band.
    const os = getComputedStyle(owner);
    if (os.position !== 'sticky' || os.top === 'auto') continue;
    const track = owner.parentElement;
    if (!track || track === document.body) continue;
    const bandTop = owner.getBoundingClientRect().bottom;
    const bandBottom = bandTop + travel;
    // The track's own image or generated boxes may paint anywhere in the band.
    const inBand = (rect: DOMRect) =>
      rect.bottom > bandTop + 0.5 && rect.top < bandBottom - 0.5;
    let occupied =
      getComputedStyle(track).backgroundImage !== 'none' ||
      generatedPaints(track) ||
      [...track.childNodes].some((child) => {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim())
          return false;
        const range = document.createRange();
        range.selectNodeContents(child);
        return inBand(range.getBoundingClientRect());
      });
    // Fixed boxes stay with the viewport, not the page.
    const inFixed = (el: Element): boolean => {
      for (let at: Element | null = el; at; at = at.parentElement)
        if (getComputedStyle(at).position === 'fixed') return true;
      return false;
    };
    // Out-of-flow boxes below the band, which must move up with what follows.
    const below: [Element, DOMRect][] = [];
    for (const el of occupied ? [] : document.querySelectorAll('*')) {
      if (owner.contains(el) || el.contains(track)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top >= bandBottom - 0.5) {
        if (getComputedStyle(el).position === 'absolute' && !inFixed(el))
          below.push([el, rect]);
        continue;
      }
      if (!inBand(rect) || !paints(el)) continue;
      if (track.contains(el) || !inFixed(el)) {
        occupied = true;
        break;
      }
    }
    if (occupied) continue;
    const before = track.getBoundingClientRect().height;
    const stage = owner.getBoundingClientRect();
    const saved = (['height', 'min-height', 'max-height'] as const).map(
      (property) =>
        [
          property,
          track.style.getPropertyValue(property),
          track.style.getPropertyPriority(property),
        ] as const,
    );
    const restore = () => {
      for (const [property, value, priority] of saved)
        if (value) track.style.setProperty(property, value, priority);
        else track.style.removeProperty(property);
    };
    const ts = getComputedStyle(track);
    // A content-box height leaves out the track's own padding and border.
    const frame =
      ts.boxSizing === 'content-box'
        ? [
            'padding-top',
            'padding-bottom',
            'border-top-width',
            'border-bottom-width',
          ]
            .map((property) => parseFloat(ts.getPropertyValue(property)) || 0)
            .reduce((sum, value) => sum + value, 0)
        : 0;
    track.style.setProperty(
      'height',
      `${before - travel - frame}px`,
      'important',
    );
    track.style.setProperty('min-height', '0px', 'important');
    track.style.setProperty('max-height', 'none', 'important');
    const removed = before - track.getBoundingClientRect().height;
    const kept = owner.getBoundingClientRect();
    // A flex or grid track can give its distance up by shrinking the stage.
    if (
      Math.abs(removed - travel) > 2 ||
      Math.abs(kept.width - stage.width) > 0.5 ||
      Math.abs(kept.height - stage.height) > 0.5 ||
      below.some(([el, rect]) => {
        const now = el.getBoundingClientRect();
        return (
          Math.abs(now.top - (rect.top - removed)) > 0.5 ||
          Math.abs(now.left - rect.left) > 0.5 ||
          Math.abs(now.height - rect.height) > 0.5
        );
      })
    ) {
      restore();
      continue;
    }
    restores.push(restore);
    collapsedTracks.push(track);
    out.push({ rootKey, removed });
  }
  // An ancestor can keep the document tall: measure it, without the empty
  // overflow a shortened track leaves in its band.
  let height = 0;
  if (out.length) {
    const clipped = collapsedTracks.map((track) => {
      const saved = [
        track.style.getPropertyValue('overflow-y'),
        track.style.getPropertyPriority('overflow-y'),
      ] as const;
      track.style.setProperty('overflow-y', 'clip', 'important');
      return () =>
        saved[0]
          ? track.style.setProperty('overflow-y', saved[0], saved[1])
          : track.style.removeProperty('overflow-y');
    });
    height = Math.max(
      innerHeight,
      document.documentElement.scrollHeight,
      document.body?.scrollHeight ?? 0,
    );
    for (const unclip of clipped) unclip();
  }
  return { tracks: out, height };
}

/** Undo `collapseScrollTracksInPage`; idempotent. Self-contained. */
export function restoreScrollTracksInPage(stateKey: string): void {
  const state = globalThis as unknown as Record<string, unknown>;
  const key = `${stateKey}_collapsedTracks`;
  const restores = state[key] as (() => void)[] | undefined;
  delete state[key];
  for (const restore of [...(restores ?? [])].reverse()) restore();
}

export async function collapseScrollTracks(
  host: CaptureHost,
  stateKey: string,
  ranges: readonly CapturePinnedRange[],
  /** Told just before the page starts collapsing, so its tracks get restored. */
  started?: () => void,
): Promise<CollapsedScrollTracks> {
  const byRoot = new Map(
    ranges.flatMap((range) =>
      range.rootKey && range.ownerSourceKey !== undefined
        ? [[range.rootKey, range] as const]
        : [],
    ),
  );
  if (!byRoot.size) return { removed: new Map(), total: 0, height: 0 };
  started?.();
  const collapsed = await host.evaluate(collapseScrollTracksInPage, {
    stateKey,
    ranges: [...byRoot].map(([rootKey, range]) => ({
      rootKey,
      travel: range.activeEnd - range.start,
    })),
  });
  const removed = new Map<number, number>();
  let total = 0;
  for (const { rootKey, removed: px } of collapsed.tracks) {
    removed.set(byRoot.get(rootKey)!.ownerSourceKey!, px);
    total += px;
  }
  return { removed, total, height: collapsed.height };
}
