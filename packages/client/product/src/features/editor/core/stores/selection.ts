import { create } from 'zustand';
import { captureCanvasTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';

interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;
  editingPathId: string | null;

  /** Replace selection with a single node (e.g. click). */
  select: (id: string) => void;
  /** Replace entire selection set (e.g. marquee continuous update). */
  setSelection: (ids: Iterable<string>) => void;
  /** Restore history-owned UI context without choosing a new text source. */
  restoreSelection: (ids: Iterable<string>) => void;
  /** Remove one node from selection (e.g. shift-click deselect). */
  deselect: (id: string) => void;
  /** Clear all selection. */
  clearSelection: () => void;
  /** Toggle one node in/out of selection (e.g. shift-click). */
  toggleSelect: (id: string) => void;
  setHovered: (id: string | null) => void;
  setDropTargetFrame: (id: string | null) => void;
  setEditingPathId: (id: string | null) => void;
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selectedIds: new Set(),
  hoveredId: null,
  dropTargetFrameId: null,
  editingPathId: null,

  select: (id) => {
    set((state) => {
      if (state.selectedIds.size === 1 && state.selectedIds.has(id)) return state;
      return { selectedIds: new Set([id]) };
    });
    captureCanvasTextCreationProperties(get().selectedIds);
  },
  setSelection: (ids) => {
    const selectedIds = new Set(ids);
    set({ selectedIds });
    captureCanvasTextCreationProperties(selectedIds);
  },
  restoreSelection: (ids) => {
    set({ selectedIds: new Set(ids) });
  },

  deselect: (id) => {
    set((state) => {
      const next = new Set(state.selectedIds);
      next.delete(id);
      return { selectedIds: next };
    });
    captureCanvasTextCreationProperties(get().selectedIds);
  },

  clearSelection: () => {
    const selectedIds = new Set<string>();
    set({ selectedIds });
    captureCanvasTextCreationProperties(selectedIds);
  },

  toggleSelect: (id) => {
    set((state) => {
      const next = new Set(state.selectedIds);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return { selectedIds: next };
    });
    captureCanvasTextCreationProperties(get().selectedIds);
  },

  setHovered: (id) =>
    set((state) => {
      if (state.hoveredId === id) return state;
      return { hoveredId: id };
    }),
  setDropTargetFrame: (id) => set({ dropTargetFrameId: id }),
  setEditingPathId: (id) => set({ editingPathId: id }),
}));
