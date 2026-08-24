import type { RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  getClientHost,
  type ToolbarGlassHost,
  type ToolbarGlassRect,
  type ToolbarGlassRole,
} from '@/platform';

const NATIVE_SURFACE_SELECTOR = [
  '[data-native-toolbar-glass="bar"]',
  '[data-native-toolbar-glass="selection"]',
  '[data-native-toolbar-glass="auxiliary"]',
  '[data-native-toolbar-glass="tabBlur"]',
].join(', ');

const NATIVE_GLASS_ROLES: readonly ToolbarGlassRole[] = [
  'bar',
  'selection',
  'auxiliary',
  'tabBlur',
];

/** Hard ceiling on how long one transition is tracked. `transitionend` /
 *  `transitioncancel` clear entries on the normal path; this only bounds the
 *  leak when an element is unmounted mid-transition and its cancel event never
 *  reaches us. Generous on purpose — it must outlast any real chrome animation. */
const TRANSITION_MAX_MS = 2000;

interface ToolbarGlassHostState {
  generation: number;
  tail?: Promise<void>;
}

const toolbarGlassHostStates = new WeakMap<ToolbarGlassHost, ToolbarGlassHostState>();

function getToolbarGlassHostState(host: ToolbarGlassHost): ToolbarGlassHostState {
  const existing = toolbarGlassHostStates.get(host);
  if (existing) return existing;
  const state = { generation: 0 };
  toolbarGlassHostStates.set(host, state);
  return state;
}

function enqueueToolbarGlassHostOperation(
  state: ToolbarGlassHostState,
  operation: () => Promise<void>,
): Promise<void> {
  const result = state.tail ? state.tail.then(operation) : operation();
  const tail = result.catch(() => {});
  state.tail = tail;
  void tail.finally(() => {
    if (state.tail === tail) state.tail = undefined;
  });
  return result;
}

function getNativeGlassRole(element: HTMLElement): ToolbarGlassRole | undefined {
  const marker = element.dataset.nativeToolbarGlass;
  return NATIVE_GLASS_ROLES.find((role) => role === marker);
}

export function measureNativeToolbarGlassRects(root: HTMLElement): ToolbarGlassRect[] {
  const rects = new Map<ToolbarGlassRole, ToolbarGlassRect>();
  const candidates = [
    ...(root.matches(NATIVE_SURFACE_SELECTOR) ? [root] : []),
    ...root.querySelectorAll<HTMLElement>(NATIVE_SURFACE_SELECTOR),
  ];

  for (const surface of candidates) {
    const role = getNativeGlassRole(surface);
    if (!role) continue;
    const bounds = surface.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) continue;
    rects.set(role, {
      role,
      x: bounds.left,
      y: bounds.top,
      width: bounds.width,
      height: bounds.height,
      // The tab band is revealed through the connected tab's already-clipped
      // silhouette. Rounding its native backing rectangle would cut the blur
      // away a second time at the two concave shoulders.
      cornerRadius:
        role === 'tabBlur' ? 0 : Math.min(bounds.width, bounds.height) / 2,
    });
  }

  return NATIVE_GLASS_ROLES.flatMap((role) => {
    const rect = rects.get(role);
    return rect ? [rect] : [];
  });
}

export async function syncNativeToolbarGlass(
  root: HTMLElement,
  host: ToolbarGlassHost,
  viewportHeight: number,
): Promise<void> {
  const mode = await host.sync(measureNativeToolbarGlassRects(root), viewportHeight);
  if (mode === 'unavailable') {
    delete root.dataset.nativeToolbarGlassMode;
    return;
  }
  root.dataset.nativeToolbarGlassMode = mode;
}

export interface NativeToolbarGlassConnection {
  (): void;
  refresh(): void;
}

export function connectNativeToolbarGlass(
  root: HTMLElement,
  host: ToolbarGlassHost,
): NativeToolbarGlassConnection {
  const hostState = getToolbarGlassHostState(host);
  const generation = ++hostState.generation;
  let frame = 0;
  let disposed = false;
  let dirty = false;
  let inFlight: Promise<void> | undefined;
  const isCurrent = () => !disposed && hostState.generation === generation;

  // While a transition runs, the geometry changes every frame, so the sync
  // follows it with rAF. A transition on a node that gets UNMOUNTED mid-flight
  // fires `transitioncancel` on the DETACHED node, where it can't bubble up to
  // `root` — a plain counter would never come back down and the follow-loop
  // would resync forever. Entries therefore expire on their own.
  // An array, not a Set: two transitions can start in the same coarsened
  // `performance.now()` tick and must stay two entries.
  let runningTransitions: number[] = [];
  const pruneTransitions = () => {
    const now = performance.now();
    runningTransitions = runningTransitions.filter(
      (expiresAt) => expiresAt > now,
    );
    return runningTransitions.length;
  };

  const flush = () => {
    frame = 0;
    if (!isCurrent()) return;
    if (inFlight) {
      if (pruneTransitions() > 0) frame = window.requestAnimationFrame(flush);
      return;
    }
    dirty = false;
    inFlight = enqueueToolbarGlassHostOperation(hostState, async () => {
      if (!isCurrent()) return;
      const mode = await host.sync(measureNativeToolbarGlassRects(root), window.innerHeight);
      if (!isCurrent()) return;
      if (mode === 'unavailable') {
        delete root.dataset.nativeToolbarGlassMode;
        return;
      }
      root.dataset.nativeToolbarGlassMode = mode;
    })
      .catch(() => {
        if (isCurrent()) delete root.dataset.nativeToolbarGlassMode;
      })
      .finally(() => {
        inFlight = undefined;
        if (isCurrent() && dirty) flush();
      });
    if (pruneTransitions() > 0) frame = window.requestAnimationFrame(flush);
  };
  const schedule = () => {
    dirty = true;
    if (!frame) frame = window.requestAnimationFrame(flush);
  };

  const resizeObserver = new ResizeObserver(schedule);
  const observeSurfaces = () => {
    resizeObserver.disconnect();
    resizeObserver.observe(root);
    for (const surface of root.querySelectorAll<HTMLElement>(NATIVE_SURFACE_SELECTOR)) {
      resizeObserver.observe(surface);
    }
  };
  const mutationObserver = new MutationObserver(() => {
    observeSurfaces();
    schedule();
  });
  const onTransitionRun = () => {
    runningTransitions.push(performance.now() + TRANSITION_MAX_MS);
    schedule();
  };
  const onTransitionDone = () => {
    // Entries are interchangeable tokens — which one ended doesn't matter, and
    // any straggler expires on its own.
    runningTransitions.shift();
    schedule();
  };

  observeSurfaces();
  mutationObserver.observe(root, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-native-toolbar-glass'],
    childList: true,
    subtree: true,
  });
  window.addEventListener('resize', schedule);
  root.addEventListener('transitionrun', onTransitionRun);
  root.addEventListener('transitionend', onTransitionDone);
  root.addEventListener('transitioncancel', onTransitionDone);
  schedule();

  const disconnect = (() => {
    disposed = true;
    mutationObserver.disconnect();
    resizeObserver.disconnect();
    window.removeEventListener('resize', schedule);
    root.removeEventListener('transitionrun', onTransitionRun);
    root.removeEventListener('transitionend', onTransitionDone);
    root.removeEventListener('transitioncancel', onTransitionDone);
    if (frame) window.cancelAnimationFrame(frame);
    delete root.dataset.nativeToolbarGlassMode;
    void enqueueToolbarGlassHostOperation(hostState, async () => {
      await Promise.resolve();
      if (hostState.generation === generation) await host.clear();
    }).catch(() => {});
  }) as NativeToolbarGlassConnection;
  disconnect.refresh = schedule;
  return disconnect;
}

export function useNativeToolbarGlass(rootRef: RefObject<HTMLElement | null>): void {
  useMountEffect(() => {
    const root = rootRef.current;
    const host = getClientHost().toolbarGlass;
    if (!root || !host) return;
    return connectNativeToolbarGlass(root, host);
  });
}
