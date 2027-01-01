import type { SelectionInteractionCompletion } from '@repo/renderer';
import { create } from 'zustand';
import { createCacheScope } from '@repo/shared';
import {
  sceneTargetKey,
  type SceneTarget,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  captureCurrentCreationProperties,
  creationPropertyReadsAreCurrent,
  type CreationPropertyReads,
} from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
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
  /**
   * The selection did not change, but its members may have: creation defaults
   * follow them, as the action that selected them captured them. Captures
   * again only when something that capture read changed since.
   */
  followCreationProperties: () => void;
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

/** Stands for the graph of a capture made while no page was shown. */
const NO_GRAPH = {};

/** One pending intent belongs to one view's store and graph attachment. */
export function createSelectionStore(
  getGraph: () => SceneGraph | null = () => useSceneStore.getState().graph,
  capture: (
    targets: Iterable<SceneTarget>,
  ) => CreationPropertyReads | null | void = captureCurrentCreationProperties,
  scenePort: Pick<
    typeof useSceneStore,
    'getState' | 'subscribe'
  > = useSceneStore,
) {
  let finishSelectionInteraction: ((committed: boolean) => void) | null = null;
  const settleExplicitSelection = (presentation: SelectionPresentation) => {
    if (presentation !== 'preview') finishSelectionInteraction?.(false);
  };
  // Owned by this store: what the last creation-property capture read, for
  // the selection it captured. One slot, replaced by every capture; valid
  // while that selection, its graph and the values it read are current. The
  // main canvas's store outlives every file it shows, and a graph reaches its
  // whole document, so what was read is held by its graph, never by the slot.
  const captureScope = createCacheScope();
  const lastCapture = captureScope.slot<{
    readonly selection: SceneSelection;
    readonly byGraph: WeakMap<
      object,
      {
        version: number | undefined;
        readonly reads: CreationPropertyReads | null;
      }
    >;
  } | null>(null);
  const captureSelection = (selection: SceneSelection) => {
    const reads = capture(sceneSelectionTargets(selection)) ?? null;
    const graph = getGraph();
    lastCapture.current = {
      selection: store.getState().selection,
      byGraph: new WeakMap([
        [graph ?? NO_GRAPH, { version: graph?.getVersion(), reads }],
      ]),
    };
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
        captureSelection(get().selection);
      },
      setSelection: (targets, presentation = 'settled') => {
        settleExplicitSelection(presentation);
        const selection = normalizeSelection(
          createSceneSelection(targets),
          getGraph(),
        );
        // A marquee re-asserts its selection on every pointermove, and many of
        // those moves resolve to the selection already held. A fresh reference
        // would wake every consumer for a write that changed nothing, so an
        // unchanged selection is not published. Capture still runs: `select`
        // re-captures on a no-op too, and this is only about who is notified.
        set((state) => {
          const editingPathId = editingPathForSelection(
            state.editingPathId,
            selection,
          );
          // A live marquee can cross a stacking edit without changing members.
          // Its order is observable by commands such as Subtract.
          return sceneSelectionEquals(
            state.selection,
            selection,
            presentation === 'preview' ? 'ordered' : 'membership',
          ) && state.editingPathId === editingPathId
            ? state
            : {
                selection,
                editingPathId,
                ...selectionIntent(state, presentation),
              };
        });
        captureSelection(selection);
      },
      restoreSelection: (snapshot) => {
        settleExplicitSelection('settled');
        set((state) => {
          const selection = normalizeSelection(
            restoreSceneSelection(snapshot),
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
        captureSelection(get().selection);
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
        captureSelection(selection);
      },

      followCreationProperties: () => {
        const selection = get().selection;
        const graph = getGraph();
        const captured = lastCapture.current;
        const last =
          captured?.selection === selection
            ? captured.byGraph.get(graph ?? NO_GRAPH)
            : undefined;
        if (last) {
          const version = graph?.getVersion();
          if (last.version === version) return;
          if (
            graph !== null &&
            last.reads !== null &&
            creationPropertyReadsAreCurrent(last.reads, graph)
          ) {
            last.version = version;
            return;
          }
        }
        captureSelection(selection);
      },

      toggleSelect: (target, presentation = 'settled') => {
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
        captureSelection(get().selection);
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
