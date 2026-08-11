import { create } from 'zustand';
import { sceneTargetKey, type SceneTarget } from '@repo/engine/scene';
import { captureCanvasTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';
import {
  createSceneSelection,
  removeSceneSelectionTarget,
  restoreSceneSelection,
  sceneSelectionNodeIds,
  toggleSceneSelectionTarget,
  type SceneSelection,
  type SceneSelectionSnapshot,
} from '@/features/editor/core/selection/sceneSelection';

interface SelectionState {
  selection: SceneSelection;
  hoveredTarget: SceneTarget | null;
  dropTargetFrameId: string | null;
  editingPathId: string | null;

  /** Replace selection with a single scene target (e.g. click). */
  select: (target: SceneTarget) => void;
  /** Replace entire selection set (e.g. marquee continuous update). */
  setSelection: (targets: Iterable<SceneTarget>) => void;
  /** Restore history-owned UI context without choosing a new text source. */
  restoreSelection: (snapshot: SceneSelectionSnapshot) => void;
  /** Remove one target from selection (e.g. shift-click deselect). */
  deselect: (target: SceneTarget) => void;
  /** Clear all selection. */
  clearSelection: () => void;
  /** Toggle one target in/out of selection (e.g. shift-click). */
  toggleSelect: (target: SceneTarget) => void;
  setHovered: (target: SceneTarget | null) => void;
  setDropTargetFrame: (id: string | null) => void;
  setEditingPathId: (id: string | null) => void;
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selection: createSceneSelection(),
  hoveredTarget: null,
  dropTargetFrameId: null,
  editingPathId: null,

  select: (target) => {
    set((state) => {
      const key = sceneTargetKey(target);
      if (
        state.selection.targets.size === 1 &&
        state.selection.primaryKey === key
      ) {
        return state;
      }
      return { selection: createSceneSelection([target]) };
    });
    captureCanvasTextCreationProperties(sceneSelectionNodeIds(get().selection));
  },
  setSelection: (targets) => {
    const selection = createSceneSelection(targets);
    set({ selection });
    captureCanvasTextCreationProperties(sceneSelectionNodeIds(selection));
  },
  restoreSelection: (snapshot) => {
    set({ selection: restoreSceneSelection(snapshot) });
  },

  deselect: (target) => {
    set((state) => ({
      selection: removeSceneSelectionTarget(state.selection, target),
    }));
    captureCanvasTextCreationProperties(sceneSelectionNodeIds(get().selection));
  },

  clearSelection: () => {
    const selection = createSceneSelection();
    set({ selection });
    captureCanvasTextCreationProperties(sceneSelectionNodeIds(selection));
  },

  toggleSelect: (target) => {
    set((state) => ({
      selection: toggleSceneSelectionTarget(state.selection, target),
    }));
    captureCanvasTextCreationProperties(sceneSelectionNodeIds(get().selection));
  },

  setHovered: (target) =>
    set((state) => {
      if (
        (state.hoveredTarget === null && target === null) ||
        (state.hoveredTarget !== null &&
          target !== null &&
          sceneTargetKey(state.hoveredTarget) === sceneTargetKey(target))
      ) {
        return state;
      }
      return { hoveredTarget: target };
    }),
  setDropTargetFrame: (id) => set({ dropTargetFrameId: id }),
  setEditingPathId: (id) => set({ editingPathId: id }),
}));
