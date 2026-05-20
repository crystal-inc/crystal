import { create } from 'zustand';

interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;
  editingPathId: string | null;
  /**
   * Last layer-panel row the user interacted with (click / shift-click).
   * Drives "where the F2 rename input opens" when the multi-selection
   * spans several rows — the input lands on the row the user touched
   * most recently. Resets to `null` on `clearSelection`.
   */
  lastInteractedRowId: string | null;

  /** Replace selection with a single node (e.g. click). */
  select: (id: string) => void;
  /** Replace entire selection set (e.g. marquee continuous update). */
  setSelection: (ids: Iterable<string>) => void;
  /** Remove one node from selection (e.g. shift-click deselect). */
  deselect: (id: string) => void;
  /** Clear all selection. */
  clearSelection: () => void;
  /** Toggle one node in/out of selection (e.g. shift-click). */
  toggleSelect: (id: string) => void;
  setHovered: (id: string | null) => void;
  setDropTargetFrame: (id: string | null) => void;
  setEditingPathId: (id: string | null) => void;
  setLastInteractedRowId: (id: string | null) => void;
}

export const useSelectionStore = create<SelectionState>((set) => ({
  selectedIds: new Set(),
  hoveredId: null,
  dropTargetFrameId: null,
  editingPathId: null,
  lastInteractedRowId: null,

  select: (id) =>
    set((state) => {
      if (state.selectedIds.size === 1 && state.selectedIds.has(id)) return state;
      return { selectedIds: new Set([id]) };
    }),
  setSelection: (ids) => set({ selectedIds: new Set(ids) }),

  deselect: (id) =>
    set((state) => {
      const next = new Set(state.selectedIds);
      next.delete(id);
      return { selectedIds: next };
    }),

  clearSelection: () => set({ selectedIds: new Set(), lastInteractedRowId: null }),

  toggleSelect: (id) =>
    set((state) => {
      const next = new Set(state.selectedIds);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return { selectedIds: next };
    }),

  setHovered: (id) =>
    set((state) => {
      if (state.hoveredId === id) return state;
      return { hoveredId: id };
    }),
  setDropTargetFrame: (id) => set({ dropTargetFrameId: id }),
  setEditingPathId: (id) => set({ editingPathId: id }),
  setLastInteractedRowId: (id) => set({ lastInteractedRowId: id }),
}));
