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
import type { SceneGraph } from '@repo/engine/scene';

function normalizeSelection(
  selection: SceneSelection,
  graph: SceneGraph | null,
): SceneSelection {
  return graph ? normalizeSceneSelection(selection, graph) : selection;
}

/** Contour editing belongs to one selected node, not to an independent layer. */
function editingPathForSelection(
  editingPathId: string | null,
  selection: SceneSelection,
): string | null {
  if (!editingPathId || selection.targets.size !== 1) return null;
  const target = selection.targets.values().next().value;
  return target?.kind === 'node' && target.nodeId === editingPathId
    ? editingPathId
    : null;
}

export interface SelectionState {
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

export function createSelectionStore(
  getGraph: () => SceneGraph | null = () => useSceneStore.getState().graph,
  capture: typeof captureCurrentCreationProperties = captureCurrentCreationProperties,
) {
  return create<SelectionState>((set, get) => ({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,

    select: (target) => {
      set((state) => {
        const key = sceneTargetKey(target);
        const selection = createSceneSelection([target]);
        const editingPathId = editingPathForSelection(
          state.editingPathId,
          selection,
        );
        if (
          state.selection.targets.size === 1 &&
          state.selection.primaryKey === key &&
          state.editingPathId === editingPathId
        ) {
          return state;
        }
        return { selection, editingPathId };
      });
      capture(sceneSelectionTargets(get().selection));
    },
    setSelection: (targets, primaryKey) => {
      const selection = normalizeSelection(
        createSceneSelection(targets, primaryKey),
        getGraph(),
      );
      // A marquee re-asserts its selection on every pointermove, and many of
      // those moves resolve to the selection already held. A fresh reference
      // would wake every consumer for a write that changed nothing, so an
      // unchanged selection is not published. Capture still runs — `select`
      // re-captures on a no-op too, and this is only about who is notified.
      set((state) => {
        const editingPathId = editingPathForSelection(
          state.editingPathId,
          selection,
        );
        return sceneSelectionEquals(state.selection, selection) &&
          state.editingPathId === editingPathId
          ? state
          : { selection, editingPathId };
      });
      capture(sceneSelectionTargets(selection));
    },
    restoreSelection: (snapshot) => {
      set((state) => {
        const selection = normalizeSelection(
          restoreSceneSelection(snapshot),
          getGraph(),
        );
        return {
          selection,
          editingPathId: editingPathForSelection(
            state.editingPathId,
            selection,
          ),
        };
      });
    },

    deselect: (target) => {
      set((state) => {
        const selection = removeSceneSelectionTarget(state.selection, target);
        return {
          selection,
          editingPathId: editingPathForSelection(
            state.editingPathId,
            selection,
          ),
        };
      });
      capture(sceneSelectionTargets(get().selection));
    },

    clearSelection: () => {
      const selection = createSceneSelection();
      if (get().selection.targets.size > 0 || get().editingPathId !== null)
        set({ selection, editingPathId: null });
      capture(sceneSelectionTargets(selection));
    },

    toggleSelect: (target) => {
      set((state) => {
        const selection = normalizeSelection(
          toggleSceneSelectionTarget(state.selection, target),
          getGraph(),
        );
        return {
          selection,
          editingPathId: editingPathForSelection(
            state.editingPathId,
            selection,
          ),
        };
      });
      capture(sceneSelectionTargets(get().selection));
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
}

export const useSelectionStore = createSelectionStore();
