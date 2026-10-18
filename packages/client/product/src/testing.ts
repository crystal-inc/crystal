/**
 * Test-only helpers for `@repo/product`. Import via:
 *
 *   import { __resetForMeasurement } from '@repo/product/testing';
 *
 * NEVER import this module from production code — the subpath export exists
 * specifically so test-only usage stays visible in imports and lintable
 * out of application code.
 */

import type { StoreApi } from 'zustand';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useAppThemeStore } from '@/shared/stores/theme';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { __resetThemeCacheForMeasurement } from '@/features/editor/core/engine/stateProvider';

/**
 * Every store `createStateProvider().subscribe` fans out over — which is the
 * COMPLETE set of product state the canvas engine can observe. Keeping this
 * list and that fan-out the same eleven is the point: a store the engine can read
 * but this cannot reset is a store that carries a previous run's answer into
 * the next one's measurement.
 */
const OBSERVED_STORES: readonly StoreApi<unknown>[] = [
  useSceneStore,
  useSelectionStore,
  useViewportStore,
  useToolStore,
  useAppThemeStore,
  useFrameLockStore,
  useActivePageStore,
  useEditingStore,
  useCanvasPreferencesStore,
  useFocusModeStore,
  useFocusTwinReportStore,
];

/**
 * Return the editor's module-scoped singletons to the state a freshly loaded
 * process would have, so one measured run cannot inherit another's.
 *
 * **This is a measurement seam, not product API.** The editor is a set of
 * module-level singletons by design — exactly one canvas, exactly one selection
 * — and nothing in the running product ever wants them reset. A harness that
 * boots the editor twice in one process does, and the alternative is for that
 * harness to reach into this package's internals, which would make every one of
 * these modules unable to move without breaking it.
 *
 * MEASURED, and the reason this exists. Two runs of one script — boot, add a
 * rect at a fixed world position, click its centre, count the chrome — against
 * `@repo/perf`'s recording host:
 *
 * ```
 * run 1  chromeBytes 270   viewport { x: 0,     y: 0,     scale: 1.25 }
 * run 2  chromeBytes   0   viewport { x: -2400, y: -2400, scale: 1.25 }
 * ```
 *
 * Run 1 left the camera panned. Run 2 booted into it, so the identical click
 * landed on empty canvas, selected nothing, and emitted no selection chrome.
 * Nothing about the product changed between those two numbers.
 *
 * What is deliberately NOT here, having been measured and found not to carry
 * into a run:
 *
 * - image bytes — each render engine owns and disposes its own registry.
 * - `useSceneStore.graph` pointing at a destroyed graph — `attachSceneGraph`
 *   replaces `graph`, `version` and `structuralVersion` wholesale on the next
 *   boot. (It is reset here anyway, since the store is reset as a whole.)
 */
export function __resetForMeasurement(): void {
  // FIRST: the viewport's in-flight animation frame id is module-level, not
  // part of store state, so replacing the state would strand a callback that
  // then writes a camera into the next run.
  useViewportStore.getState().cancelAnimation();

  // `getInitialState()` is the state the store's own initializer produced —
  // actions included — so this restores each store exactly as loading the
  // module did, without this file having to know any store's shape.
  for (const store of OBSERVED_STORES) {
    store.setState(store.getInitialState(), true);
  }

  // Session-sticky creation properties: a run that draws a 240 x 160 frame
  // otherwise leaves the next run's click-created frame at 240 x 160. Backed by
  // sessionStorage, which `resetAll` clears alongside the in-memory baseline.
  creationPropertyMemory.resetAll();

  // The provider's theme memo — see the note on the function itself.
  __resetThemeCacheForMeasurement();
}
