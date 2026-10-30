import type { CaptureHost } from '../capture-host';

export interface CapturePinnedRange {
  start: number;
  end: number;
  activeEnd: number;
  ownerSourceKey?: number;
  rootKey?: string;
  top?: number;
}

export interface CaptureScrollRegion {
  index: number;
  document: boolean;
  name: string;
  documentTop: number;
  maxLeft: number;
  maxTop: number;
  strideX: number;
  strideY: number;
  direction: number;
  pinnedRanges?: CapturePinnedRange[];
}

/** Page-local element handles are a canonical registry, disposed by this capture's finally block. */
export function discoverCaptureScrollRegions(
  host: CaptureHost,
  stateKey: string,
  maxNodes: number,
) {
  return host.evaluate(
    ({ stateKey, maxNodes }) => {
      const state = globalThis as unknown as Record<string, unknown>;
      const identity = {
        ids: new WeakMap<Element, number>(),
        next: 0,
        retained: new WeakSet<Element>(),
      };
      state[`${stateKey}_identity`] = identity;
      const keyOf = (el: Element) => {
        let key = identity.ids.get(el);
        if (key === undefined) {
          key = identity.next++;
          identity.ids.set(el, key);
        }
        return key;
      };
      const componentRoots: string[] = [];
      state[`${stateKey}_componentRoots`] = componentRoots;
      const entries: {
        el: HTMLElement;
        left: number;
        top: number;
        document: boolean;
      }[] = [];
      const regions: CaptureScrollRegion[] = [];
      const pinned: CapturePinnedRange[] = [];
      const roots = new Set<Document | ShadowRoot>([document]);
      const findPinnedRange = (el: HTMLElement) => {
        const cs = getComputedStyle(el);
        if (
          !['sticky', 'fixed'].includes(cs.position) ||
          cs.display === 'none' ||
          cs.visibility !== 'visible' ||
          Number(cs.opacity) === 0 ||
          Boolean(el.closest('[aria-hidden="true"]'))
        )
          return;
        // Global confetti/cursor overlays are fixed to the viewport, but do
        // not own a story section or its document scroll space.
        if (
          cs.position === 'fixed' &&
          cs.pointerEvents === 'none' &&
          !el.textContent?.trim() &&
          !el.getAttribute('aria-label') &&
          el.getAttribute('role') !== 'img'
        )
          return;
        const rect = el.getBoundingClientRect();
        // Navigation bars do not define full-screen story sections.
        if (rect.height < innerHeight / 2 || rect.width < innerWidth / 2)
          return;
        const parent = el.parentElement;
        if (!parent) return;
        for (
          let ancestor: HTMLElement | null = parent;
          ancestor && ancestor !== document.body;
          ancestor = ancestor.parentElement
        ) {
          if (
            ['auto', 'scroll', 'hidden'].includes(
              getComputedStyle(ancestor).overflowY,
            )
          )
            return;
        }
        const parentRect = parent.getBoundingClientRect();
        const start = Math.max(
          0,
          rect.top + scrollY - (parseFloat(cs.top) || 0),
        );
        const activeEnd =
          parentRect.bottom + scrollY - rect.height - (parseFloat(cs.top) || 0);
        if (activeEnd <= start + 1) return;
        let end = parentRect.bottom + scrollY;
        // Negative margins can bring the next normal-flow section inside the
        // story's box. Its actual beginning is the end of the reserved space.
        let next = parent.nextElementSibling;
        while (next) {
          const nextStyle = getComputedStyle(next);
          if (
            nextStyle.display !== 'none' &&
            !['absolute', 'fixed'].includes(nextStyle.position)
          ) {
            end = Math.min(end, next.getBoundingClientRect().top + scrollY);
            break;
          }
          next = next.nextElementSibling;
        }
        // A following overlapping section can end the reserved story before
        // the source sticky release. Keep that unsupported overlap static;
        // publishing a shortened scene would place its active range outside it.
        if (end > activeEnd) {
          const rootKey = `${stateKey}_component_${componentRoots.length}`;
          componentRoots.push(rootKey);
          state[rootKey] = el;
          pinned.push({
            start,
            end,
            activeEnd,
            ownerSourceKey: keyOf(el),
            rootKey,
            top: parseFloat(cs.top) || 0,
          });
        }
      };
      const add = (el: HTMLElement, isDocument: boolean) => {
        const cs = getComputedStyle(el),
          rect = el.getBoundingClientRect();
        if (
          !isDocument &&
          (rect.width < 32 ||
            rect.height < 32 ||
            cs.visibility !== 'visible' ||
            cs.display === 'none')
        )
          return;
        const horizontal = isDocument
          ? !['hidden', 'clip'].includes(cs.overflowX)
          : ['auto', 'scroll'].includes(cs.overflowX);
        const vertical =
          !isDocument && ['auto', 'scroll'].includes(cs.overflowY);
        const width = isDocument ? innerWidth : el.clientWidth;
        const height = isDocument ? innerHeight : el.clientHeight;
        const maxLeft = horizontal ? Math.max(0, el.scrollWidth - width) : 0;
        const maxTop = isDocument
          ? Math.max(
              0,
              Math.max(
                document.documentElement.scrollHeight,
                document.body?.scrollHeight ?? 0,
              ) - height,
            )
          : vertical
            ? Math.max(0, el.scrollHeight - height)
            : 0;
        if (maxLeft <= 1 && maxTop <= 1) return;
        const index = entries.length;
        entries.push({
          el,
          left: el.scrollLeft,
          top: el.scrollTop,
          document: isDocument,
        });
        regions.push({
          index,
          document: isDocument,
          name: isDocument
            ? 'Page scroll'
            : (
                el.getAttribute('aria-label') ||
                el.id ||
                el.tagName.toLowerCase()
              ).slice(0, 160),
          documentTop: isDocument ? 0 : rect.top + scrollY,
          maxLeft,
          maxTop,
          strideX: Math.max(1, width),
          strideY: Math.max(1, height),
          direction: cs.direction === 'rtl' ? -1 : 1,
        });
      };
      if (document.documentElement instanceof HTMLElement)
        add(document.documentElement, true);
      const stack: Element[] = document.body
        ? [document.body]
        : document.documentElement
          ? [document.documentElement]
          : [];
      let visited = 0;
      while (stack.length) {
        const el = stack.pop()!;
        if (++visited > maxNodes) throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
        if (el instanceof HTMLElement && el !== document.body) {
          add(el, false);
          findPinnedRange(el);
        }
        if (getComputedStyle(el).display === 'none') continue;
        if (el.shadowRoot) {
          roots.add(el.shadowRoot);
          const policy = (globalThis as unknown as Record<string, unknown>)[
            `${stateKey}_policy`
          ] as
            | { sheet: CSSStyleSheet; roots: Set<Document | ShadowRoot> }
            | undefined;
          if (policy && !policy.roots.has(el.shadowRoot)) {
            el.shadowRoot.adoptedStyleSheets = [
              ...el.shadowRoot.adoptedStyleSheets,
              policy.sheet,
            ];
            policy.roots.add(el.shadowRoot);
          }
        }
        const children = el.shadowRoot?.children ?? el.children;
        for (const child of Array.from(children)) {
          if (stack.length + visited >= maxNodes)
            throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
          stack.push(child);
        }
      }
      (globalThis as unknown as Record<string, unknown>)[stateKey] = entries;
      (globalThis as unknown as Record<string, unknown>)[`${stateKey}_roots`] =
        [...roots];
      const documentRegion = regions.find((region) => region.document);
      if (documentRegion) {
        // Nested pinned containers belong to the same story, not extra columns.
        const ranges = pinned.sort(
          (a, b) => a.start - b.start || b.end - a.end,
        );
        const outerRanges: CapturePinnedRange[] = [];
        let coveredEnd = -Infinity;
        for (const range of ranges) {
          if (range.end <= coveredEnd) continue;
          outerRanges.push(range);
          coveredEnd = range.end;
        }
        documentRegion.pinnedRanges = outerRanges;
      }
      return regions;
    },
    { stateKey, maxNodes },
  );
}

export function seekCaptureScrollRegion(
  host: CaptureHost,
  stateKey: string,
  region: CaptureScrollRegion,
  left: number,
  top: number,
) {
  return host.evaluate(
    ({ stateKey, index, documentTop, left, top }) => {
      const entries = (globalThis as unknown as Record<string, unknown>)[
        stateKey
      ] as { el: HTMLElement; document: boolean }[] | undefined;
      const entry = entries?.[index];
      if (!entry?.el.isConnected)
        throw new Error('Capture scroll region was removed during capture');
      if (entry.document)
        scrollTo({ left, top: documentTop + top, behavior: 'instant' });
      else {
        entry.el.scrollIntoView({
          block: 'start',
          inline: 'nearest',
          behavior: 'instant',
        });
        entry.el.scrollTo({ left, top, behavior: 'instant' });
      }
    },
    {
      stateKey,
      index: region.index,
      documentTop: region.documentTop,
      left,
      top,
    },
  );
}

export function restoreCaptureScrollRegions(
  host: CaptureHost,
  stateKey: string,
  keepRegistry = false,
) {
  return host.evaluate(
    ({ stateKey, keepRegistry }) => {
      const state = globalThis as unknown as Record<string, unknown>;
      const entries = state[stateKey] as
        | { el: HTMLElement; left: number; top: number }[]
        | undefined;
      for (const entry of entries ?? []) {
        if (
          entry.el.scrollLeft !== entry.left ||
          entry.el.scrollTop !== entry.top
        )
          entry.el.scrollTo({
            left: entry.left,
            top: entry.top,
            behavior: 'instant',
          });
      }
      if (!keepRegistry) {
        delete state[stateKey];
        delete state[`${stateKey}_roots`];
        delete state[`${stateKey}_identity`];
        for (const root of (state[`${stateKey}_componentRoots`] as
          | string[]
          | undefined) ?? [])
          delete state[root];
        delete state[`${stateKey}_componentRoots`];
      }
    },
    { stateKey, keepRegistry },
  );
}

/** Lazy enumeration keeps a virtual scroller's huge range from allocating an unbounded array. */
export function* captureScrollStops(
  max: number,
  stride: number,
  firstStop = stride,
): Generator<number> {
  if (
    !Number.isFinite(max) ||
    max < 0 ||
    !Number.isFinite(stride) ||
    stride <= 0 ||
    !Number.isFinite(firstStop) ||
    firstStop <= 0
  )
    throw new RangeError('Invalid capture scroll extent');
  yield 0;
  for (let value = firstStop; value < max; value += stride) yield value;
  if (max > 0) yield max;
}
