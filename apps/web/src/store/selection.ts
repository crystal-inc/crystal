import { create } from 'zustand';

interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;

  select: (id: string) => void;
  selectMultiple: (ids: string[]) => void;
  deselect: (id: string) => void;
  clearSelection: () => void;
  toggleSelect: (id: string) => void;
  setHovered: (id: string | null) => void;
  setDropTargetFrame: (id: string | null) => void;
}

export const useSelectionStore = create<SelectionState>((set) => ({
  selectedIds: new Set(),
  hoveredId: null,
  dropTargetFrameId: null,

  select: (id) => set({ selectedIds: new Set([id]) }),

  selectMultiple: (ids) =>
    set((state) => {
      const next = new Set(state.selectedIds);
      for (const id of ids) next.add(id);
      return { selectedIds: next };
    }),

  deselect: (id) =>
    set((state) => {
      const next = new Set(state.selectedIds);
      next.delete(id);
      return { selectedIds: next };
    }),

  clearSelection: () => set({ selectedIds: new Set() }),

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

  setHovered: (id) => set({ hoveredId: id }),
  setDropTargetFrame: (id) => set({ dropTargetFrameId: id }),
}));
