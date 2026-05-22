/**
 * Shape and meta key for the selection sidecar that rides on Y.UndoManager
 * stack items. Owned by `useUndoSelectionSidecar` (the global capture +
 * restore loop) but shared with surfaces that need to hijack a specific
 * stack item's snapshot — e.g. the "exit editing + delete empty text"
 * combined atomic overrides the snapshot so undoing the delete re-selects
 * the restored node.
 *
 * Scope is intentionally narrow: canvas selection state ONLY. The editing
 * `nodeId` lives in the Y.Doc's `editingSessions` slot and rides yjs undo
 * directly (the apps/web editingSessionsBridge fans Y.Map changes into
 * Zustand). The PM cursor / selection range lives in PM and is restored by
 * the `yUndoBridge` plugin via its own `prevSel` meta on the same stack
 * item — separate key, no collision.
 */

export const SELECTION_KEY = 'selectionSnapshot';

export interface SelectionSnapshot {
  selectedIds: string[];
  hoveredId: string | null;
  editingPathId: string | null;
}
