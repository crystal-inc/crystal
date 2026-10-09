import type { SelectionInteractionCompletion } from '@repo/renderer';
import { create } from 'zustand';
import { sceneTargetKey, type SceneTarget } from '@repo/engine/scene';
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

import { getSceneGraphAttachmentToken, useSceneStore } from './scene';

export type SelectionPresentation = 'preview' | 'settled';
// One in-flight UI intent. This owns no graph and is retired on completion,
// cancellation, replacement, or an explicit row/keyboard selection.
let finishSelectionInteraction: ((committed: boolean) => void) | null = null;

export function hasPendingSelectionInteraction(): boolean {
  return finishSelectionInteraction !== null;
}

function normalizeSelection(selection: SceneSelection): SceneSelection {
  const graph = useSceneStore.getState().graph;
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

interface SelectionState {
  selection: SceneSelection;
  /** Settled UI intent; live membership is published independently. */
  selectionCommitVersion: number;
  beginSelectionInteraction: () => SelectionInteractionCompletion;
  hoveredTarget: SceneTarget | null;
  dropTargetFrameId: string | null;
  editingPathId: string | null;

  /** Replace selection with a single scene target (e.g. click). */
  select: (target: SceneTarget, presentation?: SelectionPresentation) => void;
  /** Replace entire selection set (e.g. marquee continuous update). */
  setSelection: (
    targets: Iterable<SceneTarget>,
    presentation?: SelectionPresentation,
  ) => void;
  /** Restore history-owned UI context without choosing a new text source. */
  restoreSelection: (snapshot: SceneSelectionSnapshot) => void;
  /** Remove one target from selection (e.g. shift-click deselect). */
  deselect: (target: SceneTarget, presentation?: SelectionPresentation) => void;
  /** Clear all selection. */
  clearSelection: (presentation?: SelectionPresentation) => void;
  /** Toggle one target in/out of selection (e.g. shift-click). */
  toggleSelect: (
    target: SceneTarget,
    presentation?: SelectionPresentation,
  ) => void;
  setHovered: (target: SceneTarget | null) => void;
  setDropTargetFrame: (id: string | null) => void;
  setEditingPathId: (id: string | null) => void;
}

function selectionIntent(
  state: SelectionState,
  presentation: SelectionPresentation,
) {
  return presentation === 'preview'
    ? {}
    : { selectionCommitVersion: state.selectionCommitVersion + 1 };
}

function settleExplicitSelection(presentation: SelectionPresentation) {
  if (presentation !== 'preview') finishSelectionInteraction?.(false);
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selection: createSceneSelection(),
  selectionCommitVersion: 0,
  beginSelectionInteraction: () => {
    finishSelectionInteraction?.(false);
    let initial: SceneSelection | null = get().selection;
    let attachment = getSceneGraphAttachmentToken();
    let unsubscribe: (() => void) | null = null;
    const finish = (committed: boolean) => {
      const before = initial;
      const owner = attachment;
      const stop = unsubscribe;
      unsubscribe = null;
      stop?.();
      initial = null;
      attachment = null;
      if (finishSelectionInteraction !== finish) return;
      finishSelectionInteraction = null;
      if (
        committed &&
        before &&
        owner !== null &&
        owner === getSceneGraphAttachmentToken() &&
        !sceneSelectionEquals(before, get().selection)
      ) {
        set((state) => ({
          selectionCommitVersion: state.selectionCommitVersion + 1,
        }));
      }
    };
    finishSelectionInteraction = finish;
    unsubscribe = useSceneStore.subscribe((state) => {
      if (state.graph === null || getSceneGraphAttachmentToken() !== attachment)
        finish(false);
    });
    return Object.assign(finish, {
      isCurrent: () => finishSelectionInteraction === finish,
    });
  },
  hoveredTarget: null,
  dropTargetFrameId: null,
  editingPathId: null,

  select: (target, presentation = 'settled') => {
    settleExplicitSelection(presentation);
    set((state) => {
      const key = sceneTargetKey(target);
      const selection = createSceneSelection([target]);
      const editingPathId = editingPathForSelection(
        state.editingPathId,
        selection,
      );
      if (
        state.selection.targets.size === 1 &&
        state.selection.targets.has(key) &&
        state.editingPathId === editingPathId
      ) {
        return state;
      }
      return {
        selection,
        editingPathId,
        ...selectionIntent(state, presentation),
      };
    });
    captureCurrentCreationProperties(sceneSelectionTargets(get().selection));
  },
  setSelection: (targets, presentation = 'settled') => {
    settleExplicitSelection(presentation);
    const selection = normalizeSelection(createSceneSelection(targets));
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
        : { selection, editingPathId, ...selectionIntent(state, presentation) };
    });
    captureCurrentCreationProperties(sceneSelectionTargets(selection));
  },
  restoreSelection: (snapshot) => {
    settleExplicitSelection('settled');
    set((state) => {
      const selection = normalizeSelection(restoreSceneSelection(snapshot));
      const editingPathId = editingPathForSelection(
        state.editingPathId,
        selection,
      );
      return sceneSelectionEquals(state.selection, selection) &&
        state.editingPathId === editingPathId
        ? state
        : { selection, editingPathId, ...selectionIntent(state, 'settled') };
    });
  },

  deselect: (target, presentation = 'settled') => {
    settleExplicitSelection(presentation);
    set((state) => {
      const selection = removeSceneSelectionTarget(state.selection, target);
      const editingPathId = editingPathForSelection(
        state.editingPathId,
        selection,
      );
      return selection === state.selection &&
        state.editingPathId === editingPathId
        ? state
        : { selection, editingPathId, ...selectionIntent(state, presentation) };
    });
    captureCurrentCreationProperties(sceneSelectionTargets(get().selection));
  },

  clearSelection: (presentation = 'settled') => {
    settleExplicitSelection(presentation);
    const selection = createSceneSelection();
    if (get().selection.targets.size > 0 || get().editingPathId !== null)
      set((state) => ({
        selection,
        editingPathId: null,
        ...selectionIntent(state, presentation),
      }));
    captureCurrentCreationProperties(sceneSelectionTargets(selection));
  },

  toggleSelect: (target, presentation = 'settled') => {
    settleExplicitSelection(presentation);
    set((state) => {
      const selection = normalizeSelection(
        toggleSceneSelectionTarget(state.selection, target),
      );
      return {
        selection,
        editingPathId: editingPathForSelection(state.editingPathId, selection),
        ...selectionIntent(state, presentation),
      };
    });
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

// HMR is another owner exit: no old subscription or selection snapshot survives it.
import.meta.hot?.dispose(() => finishSelectionInteraction?.(false));
