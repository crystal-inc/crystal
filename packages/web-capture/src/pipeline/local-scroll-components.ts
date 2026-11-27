import type { WebImportLayerNode } from '@repo/api-contracts';
import { CaptureFailedError, type CaptureHost } from '../capture-host';
import { parseColor } from '../css-paints';

type ScrollFacts = NonNullable<
  NonNullable<WebImportLayerNode['interaction']>['scrollContainer']
>;
export interface LocalScrollComponent {
  sourceKey: number;
  facts: ScrollFacts;
  unsupported?: string;
  sampled?: boolean;
  rootKey?: string;
}

export interface LocalScrollComponentScope {
  components: LocalScrollComponent[];
  discoveredCount: number;
}

/** Bounded, reversible observations of native scrollers; source handlers never leave the page. */
export async function observeLocalScrollComponents(
  host: CaptureHost,
  stateKey: string,
  rootKey?: string,
  probeControls = true,
): Promise<LocalScrollComponent[]> {
  return (
    await observeLocalScrollComponentScope(
      host,
      stateKey,
      rootKey,
      false,
      probeControls,
    )
  ).components;
}

/** Observe a mounted component's actual scrollers without replacing the page registry. */
export async function observeLocalScrollComponentScope(
  host: CaptureHost,
  stateKey: string,
  rootKey?: string,
  excludeRoot = false,
  probeControls = true,
): Promise<LocalScrollComponentScope> {
  const observed = await host
    .evaluate(
      async ({ stateKey, rootKey, excludeRoot, probeControls }) => {
        const state = globalThis as unknown as Record<string, unknown>;
        const entries = state[stateKey] as
          | { el: HTMLElement; document: boolean }[]
          | undefined;
        const candidates = (entries ?? []).filter((entry) => !entry.document);
        let scopeRoot: Element | undefined;
        if (rootKey) {
          const root = state[rootKey];
          if (!(root instanceof Element) || !root.isConnected)
            throw new Error('CRYSTAL_CAPTURE_ROOT_DETACHED');
          scopeRoot = root;
          candidates.length = 0;
          const stack: Element[] = [root];
          let visited = 0;
          while (stack.length) {
            const current = stack.pop()!;
            if (++visited > 10000)
              throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
            const css = getComputedStyle(current);
            if (css.display === 'none') continue;
            if (
              current instanceof HTMLElement &&
              current !== document.body &&
              current !== document.documentElement
            ) {
              const rect = current.getBoundingClientRect();
              if (
                rect.width >= 32 &&
                rect.height >= 32 &&
                css.visibility === 'visible' &&
                ((['auto', 'scroll'].includes(css.overflowX) &&
                  current.scrollWidth > current.clientWidth + 1) ||
                  (['auto', 'scroll'].includes(css.overflowY) &&
                    current.scrollHeight > current.clientHeight + 1))
              )
                candidates.push({ el: current, document: false });
            }
            const children = current.shadowRoot?.children ?? current.children;
            for (let index = children.length - 1; index >= 0; index--) {
              if (stack.length + visited >= 10000)
                throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
              stack.push(children[index]!);
            }
          }
        }
        const identity = state[`${stateKey}_identity`] as {
          ids: WeakMap<Element, number>;
          next: number;
          retained: WeakSet<Element>;
        };
        const keyOf = (el: Element) => {
          let key = identity.ids.get(el);
          if (key === undefined) {
            key = identity.next++;
            identity.ids.set(el, key);
          }
          return key;
        };
        const frame = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        const settle = async () => {
          await frame();
          await frame();
          await frame();
        };
        const results = [];
        const scrollOwners = new Set(candidates.map((entry) => entry.el));
        const controlScopes = new Map<Element, Set<HTMLElement>>();
        for (const { el } of candidates) {
          let scope: Element | null = el;
          for (
            let depth = 0;
            scope && depth <= 5 && !['BODY', 'HTML'].includes(scope.tagName);
            depth++, scope = scope.parentElement
          ) {
            if (
              scope !== el &&
              scope instanceof HTMLElement &&
              scrollOwners.has(scope)
            )
              break;
            const owners = controlScopes.get(scope) ?? new Set<HTMLElement>();
            owners.add(el);
            controlScopes.set(scope, owners);
          }
        }
        const ownsControl = (el: HTMLElement, button: HTMLButtonElement) => {
          for (
            let scope = button.parentElement;
            scope;
            scope = scope.parentElement
          ) {
            const owners = controlScopes.get(scope);
            if (owners) return owners.has(el);
          }
          return false;
        };
        const observedCandidates = candidates.filter(
          (entry) => !excludeRoot || entry.el !== scopeRoot,
        );
        for (const entry of observedCandidates.slice(0, 4)) {
          const el = entry.el;
          if (!el.isConnected) continue;
          const left = el.scrollLeft,
            top = el.scrollTop;
          const width = el.scrollWidth,
            height = el.scrollHeight;
          const originalUrl = location.href,
            documentX = scrollX,
            documentY = scrollY;
          const documentSize = () => ({
            width: Math.max(
              innerWidth,
              document.documentElement.scrollWidth,
              document.body?.scrollWidth ?? 0,
            ),
            height: Math.max(
              innerHeight,
              document.documentElement.scrollHeight,
              document.body?.scrollHeight ?? 0,
            ),
          });
          const originalDocumentSize = documentSize();
          const children = Array.from(el.children);
          identity.retained.add(el);
          const descendants = document.createTreeWalker(
            el,
            NodeFilter.SHOW_ELEMENT,
          );
          let retained = 0;
          while (descendants.nextNode()) {
            if (++retained > 10000)
              throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
            identity.retained.add(descendants.currentNode as Element);
          }
          const structuralIdentity = children.map(keyOf).join(',');
          const contentOf = () =>
            JSON.stringify([
              (el.textContent ?? '').slice(0, 32768),
              Array.from(el.querySelectorAll('img'))
                .slice(0, 128)
                .map((image) => image.getAttribute('src')),
            ]);
          const initialContent = contentOf();
          const originalRect = el.getBoundingClientRect();
          let owner: Element | null = el.parentElement;
          let buttons: HTMLButtonElement[] = [];
          for (
            let depth = 0;
            owner && depth < 5 && !['BODY', 'HTML'].includes(owner.tagName);
            depth++, owner = owner.parentElement
          ) {
            // A nested scroller cannot borrow a control group outside its
            // nearest native scroll owner.
            if (owner instanceof HTMLElement && scrollOwners.has(owner)) break;
            const candidates = Array.from(
              owner.querySelectorAll('button'),
            ).filter(
              (button) =>
                !button.form &&
                ownsControl(el, button) &&
                (/\b(next|previous|prev)\b/i.test(
                  button.getAttribute('aria-label') ?? '',
                ) ||
                  button.hasAttribute('aria-current') ||
                  button.hasAttribute('aria-selected')),
            );
            if (candidates.length && candidates.length <= 48) {
              buttons = candidates;
              break;
            }
          }
          const selected = buttons.filter(
            (button) =>
              button.hasAttribute('aria-current') ||
              button.hasAttribute('aria-selected'),
          );
          const selectedIndex = selected.findIndex(
            (button) =>
              ['true', 'step', 'page'].includes(
                button.getAttribute('aria-current') ?? '',
              ) || button.getAttribute('aria-selected') === 'true',
          );
          const next = buttons.find((button) =>
            /\bnext\b/i.test(button.getAttribute('aria-label') ?? ''),
          );
          const previous = buttons.find((button) =>
            /\b(previous|prev)\b/i.test(
              button.getAttribute('aria-label') ?? '',
            ),
          );
          const controlOwner = buttons.length && owner ? owner : el;
          const assertLocalState = () => {
            const size = documentSize(),
              rect = el.getBoundingClientRect();
            if (
              location.href !== originalUrl ||
              scrollX !== documentX ||
              scrollY !== documentY ||
              size.width !== originalDocumentSize.width ||
              size.height !== originalDocumentSize.height ||
              !el.isConnected ||
              Math.abs(rect.height - originalRect.height) > 0.5 ||
              Math.abs(rect.width - originalRect.width) > 0.5
            )
              throw new Error('CRYSTAL_CAPTURE_UNSAFE_SCROLL_CONTROL');
          };
          const click = async (button: HTMLButtonElement) => {
            let outside = false;
            const check = (records: MutationRecord[]) => {
              for (const record of records)
                if (
                  record.target.isConnected &&
                  !controlOwner.contains(record.target)
                )
                  outside = true;
            };
            const observer = new MutationObserver(check);
            try {
              observer.observe(document.documentElement, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true,
              });
              const scope = controlOwner.getRootNode();
              if (scope instanceof ShadowRoot)
                observer.observe(scope, {
                  subtree: true,
                  childList: true,
                  characterData: true,
                  attributes: true,
                });
              button.click();
              // Only the event's immediate microtask belongs to this probe. Unrelated
              // timers and animation frames may update the rest of a live page.
              await Promise.resolve();
              check(observer.takeRecords());
            } finally {
              observer.disconnect();
            }
            await settle();
            if (outside)
              throw new Error('CRYSTAL_CAPTURE_UNSAFE_SCROLL_CONTROL');
            assertLocalState();
          };
          const styleElements = [
            ...children,
            ...selected.flatMap((button) => [
              button,
              ...Array.from(button.querySelectorAll('*')),
            ]),
          ].slice(0, 128);
          const styleSamples: {
            index: number;
            values: { key: number; background: string; opacity: number }[];
          }[] = [];
          const readStyles = (index: number) => {
            styleSamples.push({
              index,
              values: styleElements.map((element) => {
                const css = getComputedStyle(element);
                return {
                  key: keyOf(element),
                  background: css.backgroundColor,
                  opacity: Number(css.opacity),
                };
              }),
            });
          };
          const stops: { left: number; top: number }[] = [];
          const controls: {
            sourceKey: number;
            action: 'next' | 'previous' | 'select';
            index?: number;
          }[] = [];
          const localScrollTo = el.scrollTo;
          const localScrollBy = el.scrollBy;
          const toDescriptor = Object.getOwnPropertyDescriptor(el, 'scrollTo');
          const byDescriptor = Object.getOwnPropertyDescriptor(el, 'scrollBy');
          // Observe settled endpoints, without spending the capture on source smooth-scroll timing.
          el.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
            Reflect.apply(localScrollTo, el, [
              typeof options === 'number'
                ? { left: options, top: y ?? 0, behavior: 'instant' }
                : { ...options, behavior: 'instant' },
            ]);
          };
          el.scrollBy = (options?: ScrollToOptions | number, y?: number) => {
            Reflect.apply(localScrollBy, el, [
              typeof options === 'number'
                ? { left: options, top: y ?? 0, behavior: 'instant' }
                : { ...options, behavior: 'instant' },
            ]);
          };
          let loop = false,
            sampled = false,
            observedSelection = false;
          try {
            if (
              probeControls &&
              selected.length > 1 &&
              selected.length <= 24 &&
              selectedIndex >= 0
            ) {
              for (const [index, button] of selected.entries()) {
                observedSelection = true;
                await click(button);
                if (
                  Array.from(el.children).map(keyOf).join(',') !==
                    structuralIdentity ||
                  contentOf() !== initialContent
                )
                  sampled = true;
                stops.push({ left: el.scrollLeft, top: el.scrollTop });
                controls.push({
                  sourceKey: keyOf(button),
                  action: 'select',
                  index,
                });
                readStyles(index);
              }
              const moved = stops.some(
                (stop) =>
                  stop.left !== stops[0]!.left || stop.top !== stops[0]!.top,
              );
              if (!moved && !sampled) {
                // Nearby dots may belong to a sibling scroller. Keep only
                // bindings that actually change this target's local state.
                stops.length = 0;
                controls.length = 0;
                styleSamples.length = 0;
              } else if (next && previous && stops.length > 1) {
                await click(next);
                const wrapsNext =
                  Math.abs(el.scrollLeft - stops[0]!.left) < 1 &&
                  Math.abs(el.scrollTop - stops[0]!.top) < 1;
                await click(selected[0]!);
                await click(previous);
                const last = stops[stops.length - 1]!;
                loop =
                  wrapsNext &&
                  Math.abs(el.scrollLeft - last.left) < 1 &&
                  Math.abs(el.scrollTop - last.top) < 1;
              }
              if (next && stops.length)
                controls.push({ sourceKey: keyOf(next), action: 'next' });
              if (previous && stops.length)
                controls.push({
                  sourceKey: keyOf(previous),
                  action: 'previous',
                });
            }
          } finally {
            try {
              try {
                if (observedSelection) await click(selected[selectedIndex]!);
              } finally {
                Reflect.apply(localScrollTo, el, [
                  { left, top, behavior: 'instant' },
                ]);
                await settle();
              }
            } finally {
              if (toDescriptor)
                Object.defineProperty(el, 'scrollTo', toDescriptor);
              else Reflect.deleteProperty(el, 'scrollTo');
              if (byDescriptor)
                Object.defineProperty(el, 'scrollBy', byDescriptor);
              else Reflect.deleteProperty(el, 'scrollBy');
              if (scrollX !== documentX || scrollY !== documentY)
                scrollTo({
                  left: documentX,
                  top: documentY,
                  behavior: 'instant',
                });
            }
          }
          if (!stops.length) {
            const css = getComputedStyle(el);
            const horizontal = width > el.clientWidth + 1;
            const max = horizontal
              ? width - el.clientWidth
              : height - el.clientHeight;
            const candidates = [
              0,
              ...children.slice(0, 22).map((child) => {
                const rect = child.getBoundingClientRect(),
                  parent = el.getBoundingClientRect();
                return horizontal
                  ? left +
                      rect.left -
                      parent.left -
                      (parseFloat(css.scrollPaddingLeft) || 0)
                  : top +
                      rect.top -
                      parent.top -
                      (parseFloat(css.scrollPaddingTop) || 0);
              }),
              max,
            ];
            const stride = horizontal ? el.clientWidth : el.clientHeight;
            for (
              let at = stride;
              at < max && candidates.length < 24;
              at += stride
            )
              candidates.push(at);
            const direction = horizontal && css.direction === 'rtl' ? -1 : 1;
            for (const value of [
              ...new Set(
                candidates.map((value) =>
                  Math.max(0, Math.min(max, value * direction)),
                ),
              ),
            ].sort((a, b) => a - b))
              stops.push(
                horizontal
                  ? { left: value * direction, top }
                  : { left, top: value },
              );
            try {
              for (const stop of stops) {
                Reflect.apply(localScrollTo, el, [
                  { ...stop, behavior: 'instant' },
                ]);
                await settle();
                assertLocalState();
                if (
                  contentOf() !== initialContent ||
                  Array.from(el.children).map(keyOf).join(',') !==
                    structuralIdentity
                )
                  sampled = true;
              }
            } finally {
              Reflect.apply(localScrollTo, el, [
                { left, top, behavior: 'instant' },
              ]);
              await settle();
              if (scrollX !== documentX || scrollY !== documentY)
                scrollTo({
                  left: documentX,
                  top: documentY,
                  behavior: 'instant',
                });
            }
          }
          let rootKey: string | undefined;
          if (sampled) {
            const roots = state[`${stateKey}_componentRoots`] as string[];
            rootKey = `${stateKey}_native_${roots.length}`;
            roots.push(rootKey);
            state[rootKey] = el;
          }
          const nearest = stops.reduce(
            (best, stop, index) =>
              Math.hypot(stop.left - left, stop.top - top) <
              Math.hypot(stops[best]!.left - left, stops[best]!.top - top)
                ? index
                : best,
            0,
          );
          results.push({
            sourceKey: keyOf(el),
            left,
            top,
            width,
            height,
            initialIndex:
              controls.some((control) => control.action === 'select') &&
              selectedIndex >= 0 &&
              selectedIndex < stops.length
                ? selectedIndex
                : nearest,
            loop,
            stops,
            controls,
            styleSamples,
            sampled,
            rootKey,
          });
        }
        return {
          observations: results,
          discoveredCount: observedCandidates.length,
        };
      },
      { stateKey, rootKey: rootKey ?? null, excludeRoot, probeControls },
    )
    .catch((error: unknown) => {
      if (
        error instanceof Error &&
        error.message.includes('CRYSTAL_CAPTURE_UNSAFE_SCROLL_CONTROL')
      )
        throw new CaptureFailedError(
          'capture failed: a scroll control changed content outside its component',
        );
      throw error;
    });
  return {
    discoveredCount: observed.discoveredCount,
    components: observed.observations.map(
      ({ sourceKey, styleSamples, sampled, rootKey, ...facts }) => {
        const byKey = new Map<
          number,
          { index: number; background: string; opacity: number }[]
        >();
        for (const sample of styleSamples)
          for (const value of sample.values) {
            const entries = byKey.get(value.key) ?? [];
            entries.push({
              index: sample.index,
              background: value.background,
              opacity: value.opacity,
            });
            byKey.set(value.key, entries);
          }
        const selectionStyles: NonNullable<ScrollFacts['selectionStyles']> = [];
        for (const [key, values] of byKey) {
          const background =
            new Set(values.map((value) => value.background)).size > 1;
          const opacity =
            new Set(values.map((value) => value.opacity)).size > 1;
          if (!background && !opacity) continue;
          selectionStyles.push({
            sourceKey: key,
            states: values.map((value) => ({
              index: value.index,
              ...(background && parseColor(value.background)
                ? { backgroundColor: parseColor(value.background) }
                : {}),
              ...(opacity ? { opacity: value.opacity } : {}),
            })),
          });
        }
        return {
          sourceKey,
          facts: {
            ...facts,
            ...(selectionStyles.length ? { selectionStyles } : {}),
          },
          ...(sampled ? { sampled, rootKey } : {}),
        };
      },
    ),
  };
}
