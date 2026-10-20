import type { SceneTarget } from '@repo/engine/scene';
import type { SceneSelectionSnapshot } from '@/features/editor/core/selection/sceneSelection';

/**
 * Shape and meta keys for the selection sidecar that rides on Y.UndoManager
 * stack items. Owned by `useUndoSelectionSidecar` (the global capture +
 * restore loop) but shared with surfaces that need to hijack a specific
 * stack item's snapshot — e.g. the "exit editing + delete empty text"
 * combined atomic overrides the snapshot so undoing the delete re-selects
 * the restored node.
 *
 * Scope is intentionally narrow: canvas selection state ONLY. The editing
 * `nodeId` is the doc's local editing session, which rides the same history
 * entry as a local effect (the product editingSessionsBridge fans its
 * changes into Zustand). The PM cursor / selection range lives in PM and is restored by
 * the `yUndoBridge` plugin via its own `prevSel` meta on the same stack
 * item — separate key, no collision.
 */

export const SELECTION_KEY = 'selectionSnapshot';

/**
 * Opt-out flag for the global sidecar's POST-write capture. When the global
 * `useUndoSelectionSidecar` sees this flag set on a brand-new stack item,
 * it skips writing `SELECTION_KEY` so the caller's pre-stamped snapshot
 * stays. Used by `atomicWithPreSelectionSnapshot` for atomics whose pre-
 * and post-write selection differ (e.g. "Exit editing + delete empty text").
 *
 * Data-driven alternative to relying on listener-registration order — this
 * way the global sidecar reads the flag and skips, instead of writing first
 * and trusting a later override to win.
 */
export const SKIP_GLOBAL_SELECTION_KEY = 'skipGlobalSelectionSnapshot';

export interface SelectionSnapshot extends SceneSelectionSnapshot {
  hoveredTarget: SceneTarget | null;
  editingPathId: string | null;
}
