import type { SelectionInteractionCompletion } from '@repo/renderer';
import { create } from 'zustand';
import {
  sceneTargetKey,
  type SceneTarget,
  type SceneGraph,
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

import { getSceneGraphAttachmentToken, useSceneStore } from './scene';

export type SelectionPresentation = 'preview' | 'settled';
export function hasPendingSelectionInteraction(
  store: Pick<typeof useSelectionStore, 'getState'> = useSelectionStore,
): boolean {
  return store.getState().hasPendingSelectionInteraction();
}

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
  /**
   * `selection` as panels present it: the live selection, except while a
   * pointer selection interaction is pending, when it stays what it was when
   * the interaction began and catches up as it finishes. A marquee or a drag
   * re-selects on pointer moves; work a panel derives from the whole
   * selection must not run inside those moves.
   */
  settledSelection: SceneSelection;
  multiSelectionBoxVisible: boolean;
  hideMultiSelectionBox: () => () => void;
  /** Apply a view-owned restriction without moving selection into another store. */
  restrictTargets: (accept: (target: SceneTarget) => boolean) => () => void;
  acceptsTarget: (target: SceneTarget) => boolean;
  /** Settled UI intent; live membership is published independently. */
  selectionCommitVersion: number;
  beginSelectionInteraction: () => SelectionInteractionCompletion;
  hasPendingSelectionInteraction: () => boolean;
  cancelSelectionInteraction: () => void;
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

/** One pending intent belongs to one view's store and graph attachment. */
export function createSelectionStore(
  getGraph: () => SceneGraph | null = () => useSceneStore.getState().graph,
  capture: typeof captureCurrentCreationProperties = captureCurrentCreationProperties,
  scenePort: Pick<
    typeof useSceneStore,
    'getState' | 'subscribe'
  > = useSceneStore,
) {
  let finishSelectionInteraction: ((committed: boolean) => void) | null = null;
  let targetFilter: ((target: SceneTarget) => boolean) | undefined;
  const multiSelectionBoxHiders = new Set<symbol>();
  const settleExplicitSelection = (presentation: SelectionPresentation) => {
    if (presentation !== 'preview') finishSelectionInteraction?.(false);
  };
  const initialSelection = createSceneSelection();
  const store = create<SelectionState>((write, get) => {
    // One publication per change: outside an interaction the presented
    // selection moves in the same write as the live one.
    const set: typeof write = (partial, replace) =>
      write((state) => {
        const next = typeof partial === 'function' ? partial(state) : partial;
        if (next === state || finishSelectionInteraction !== null) return next;
        const selection = (next as Partial<SelectionState>).selection;
        return selection !== undefined && selection !== state.settledSelection
          ? { ...next, settledSelection: selection }
          : next;
      }, replace as false);
    return {
      selection: initialSelection,
      settledSelection: initialSelection,
      multiSelectionBoxVisible: true,
      hideMultiSelectionBox() {
        const owner = Symbol();
        multiSelectionBoxHiders.add(owner);
        if (multiSelectionBoxHiders.size === 1)
          set({ multiSelectionBoxVisible: false });
        return () => {
          if (
            multiSelectionBoxHiders.delete(owner) &&
            !multiSelectionBoxHiders.size
          )
            set({ multiSelectionBoxVisible: true });
        };
      },
      acceptsTarget: (target) => targetFilter?.(target) ?? true,
      restrictTargets(accept) {
        const previous = targetFilter;
        targetFilter = accept;
        const reconcile = () => {
          const state = get();
          state.setSelection(
            [...state.selection.targets.values()].filter(accept),
          );
          if (state.hoveredTarget && !accept(state.hoveredTarget))
            state.setHovered(null);
        };
        const unsubscribe = scenePort.subscribe((next, prior) => {
          if (
            next.graph !== prior.graph ||
            next.structuralVersion !== prior.structuralVersion
          )
            reconcile();
        });
        reconcile();
        return () => {
          unsubscribe();
          if (targetFilter === accept) targetFilter = previous;
        };
      },
      selectionCommitVersion: 0,
      hasPendingSelectionInteraction: () => finishSelectionInteraction !== null,
      cancelSelectionInteraction: () => finishSelectionInteraction?.(false),
      beginSelectionInteraction: () => {
        finishSelectionInteraction?.(false);
        let initial: SceneSelection | null = get().selection;
        let attachment = getSceneGraphAttachmentToken(scenePort);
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
          if (get().settledSelection !== get().selection)
            set((state) => ({ settledSelection: state.selection }));
          if (
            committed &&
            before &&
            owner !== null &&
            owner === getSceneGraphAttachmentToken(scenePort) &&
            !sceneSelectionEquals(before, get().selection)
          ) {
            set((state) => ({
              selectionCommitVersion: state.selectionCommitVersion + 1,
            }));
          }
        };
        finishSelectionInteraction = finish;
        unsubscribe = scenePort.subscribe((state) => {
          if (
            state.graph === null ||
            getSceneGraphAttachmentToken(scenePort) !== attachment
          )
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
        if (targetFilter && !targetFilter(target)) return;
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
        capture(sceneSelectionTargets(get().selection));
      },
      setSelection: (targets, presentation = 'settled') => {
        if (targetFilter) {
          const requested = [...targets];
          const accepted = requested.filter(targetFilter);
          if (requested.length && !accepted.length) return;
          targets = accepted;
        }
        settleExplicitSelection(presentation);
        const selection = normalizeSelection(
          createSceneSelection(targets),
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
            : {
                selection,
                editingPathId,
                ...selectionIntent(state, presentation),
              };
        });
        capture(sceneSelectionTargets(selection));
      },
      restoreSelection: (snapshot) => {
        settleExplicitSelection('settled');
        set((state) => {
          const selection = normalizeSelection(
            restoreSceneSelection(
              targetFilter
                ? { targets: snapshot.targets.filter(targetFilter) }
                : snapshot,
            ),
            getGraph(),
          );
          const editingPathId = editingPathForSelection(
            state.editingPathId,
            selection,
          );
          return sceneSelectionEquals(state.selection, selection) &&
            state.editingPathId === editingPathId
            ? state
            : {
                selection,
                editingPathId,
                ...selectionIntent(state, 'settled'),
              };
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
            : {
                selection,
                editingPathId,
                ...selectionIntent(state, presentation),
              };
        });
        capture(sceneSelectionTargets(get().selection));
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
        capture(sceneSelectionTargets(selection));
      },

      toggleSelect: (target, presentation = 'settled') => {
        if (targetFilter && !targetFilter(target)) return;
        settleExplicitSelection(presentation);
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
            ...selectionIntent(state, presentation),
          };
        });
        capture(sceneSelectionTargets(get().selection));
      },

      setHovered: (target) =>
        set((state) => {
          if (target && targetFilter && !targetFilter(target)) target = null;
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
    };
  });
  // A write that bypasses the actions (a store reset) is settled here.
  store.subscribe((state) => {
    if (
      finishSelectionInteraction === null &&
      state.settledSelection !== state.selection
    )
      store.setState({ settledSelection: state.selection });
  });
  return store;
}

export const useSelectionStore = createSelectionStore();

// HMR is another owner exit: no old subscription or selection snapshot survives it.
import.meta.hot?.dispose(() =>
  useSelectionStore.getState().cancelSelectionInteraction(),
);
