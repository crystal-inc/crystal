/**
 * Shape and meta key for the selection sidecar that rides on Y.UndoManager
 * stack items. Owned by `useUndoSelectionSidecar` (the global capture +
 * restore loop) but shared with surfaces that need to hijack a specific
 * stack item's snapshot — e.g. the "delete empty text" cleanup overrides
 * the snapshot so undoing the delete re-selects the restored node.
 */

export const SELECTION_KEY = 'selectionSnapshot';

export interface SelectionSnapshot {
  selectedIds: string[];
  hoveredId: string | null;
  editingPathId: string | null;
  editing: {
    nodeId: string;
    cursorPos: number;
    selectionStart: number | null;
    selectionEnd: number | null;
  } | null;
}
