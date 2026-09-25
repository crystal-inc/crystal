import { create } from 'zustand';
import {
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { captureCurrentCreationProperties } from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
import {
  createSceneSelection,
  normalizeSceneSelection,
  removeSceneSelectionTarget,
  restoreSceneSelection,
  sceneSelectionEquals,
  sceneSelectionTargets,
  toggleSceneSelectionTarget,
  type SceneSelection,
  type SceneSelectionSnapshot,
} from '@/features/editor/core/selection/sceneSelection';

import { useSceneStore } from './scene';

function normalizeSelection(selection: SceneSelection): SceneSelection {
  const graph = useSceneStore.getState().graph;
  return graph ? normalizeSceneSelection(selection, graph) : selection;
}

interface SelectionState {
  selection: SceneSelection;
  hoveredTarget: SceneTarget | null;
  dropTargetFrameId: string | null;
  editingPathId: string | null;

  /** Replace selection with a single scene target (e.g. click). */
  select: (target: SceneTarget) => void;
  /** Replace entire selection set (e.g. marquee continuous update). */
  setSelection: (
    targets: Iterable<SceneTarget>,
    primaryKey?: SceneTargetKey | null,
  ) => void;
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
    captureCurrentCreationProperties(sceneSelectionTargets(get().selection));
  },
  setSelection: (targets, primaryKey) => {
    const selection = normalizeSelection(
      createSceneSelection(targets, primaryKey),
    );
    // A marquee re-asserts its selection on every pointermove, and many of
    // those moves resolve to the selection already held. A fresh reference
    // would wake every consumer for a write that changed nothing, so an
    // unchanged selection is not published. Capture still runs — `select`
    // re-captures on a no-op too, and this is only about who is notified.
    if (!sceneSelectionEquals(get().selection, selection)) set({ selection });
    captureCurrentCreationProperties(sceneSelectionTargets(selection));
  },
  restoreSelection: (snapshot) => {
    set({ selection: normalizeSelection(restoreSceneSelection(snapshot)) });
  },

  deselect: (target) => {
    set((state) => ({
      selection: removeSceneSelectionTarget(state.selection, target),
    }));
    captureCurrentCreationProperties(sceneSelectionTargets(get().selection));
  },

  clearSelection: () => {
    const selection = createSceneSelection();
    if (get().selection.targets.size > 0) set({ selection });
    captureCurrentCreationProperties(sceneSelectionTargets(selection));
  },

  toggleSelect: (target) => {
    set((state) => ({
      selection: normalizeSelection(
        toggleSceneSelectionTarget(state.selection, target),
      ),
    }));
    captureCurrentCreationProperties(sceneSelectionTargets(get().selection));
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
