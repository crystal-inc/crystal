import { createContext, use } from 'react';
import type { SceneTarget, SceneTargetKey } from '@repo/engine/scene';

export interface LayersContextValue {
  state: {
    collapsedKeys: Set<SceneTargetKey>;
    /** Id of the page currently in inline-rename mode, or `null`. */
    editingPageId: string | null;
    /** Row currently rendering its inline rename input. `null` when idle. */
    renamingNodeId: string | null;
    /**
     * Last layer-panel row the user interacted with (click / shift-click /
     * double-click). Drives "where the F2 rename input opens" when the
     * multi-selection spans several rows: the input lands on the row the
     * user touched most recently. Lives in `LayersContext` (UX state),
     * not the selection store (domain state). Resets to `null` when the
     * selection clears.
     */
    lastInteractedRowId: string | null;
  };
  actions: {
    toggleCollapse: (key: SceneTargetKey) => void;
    setCollapsedKeys: (
      fn: (prev: Set<SceneTargetKey>) => Set<SceneTargetKey>,
    ) => void;
    setEditingPageId: (id: string | null) => void;
    setRenamingNodeId: (id: string | null) => void;
    setLastInteractedRowId: (id: string | null) => void;
    /**
     * The selection a Shift-click range extends: what was selected right
     * after the anchor row was last clicked without Shift. A Shift-click
     * selects this plus the new range, so a later Shift-click replaces the
     * previous range (it can shrink it), as in Finder. Read at click time
     * only, so it is kept outside render state.
     */
    getRangeBase: () => readonly SceneTarget[] | null;
    setRangeBase: (targets: readonly SceneTarget[] | null) => void;
  };
}

/** Context for layer tree collapse state. */
export const LayersContext = createContext<LayersContextValue | null>(null);

/** Returns layers collapse state and actions. Throws outside LayersProvider. */
export function useLayersContext(): LayersContextValue {
  const ctx = use(LayersContext);
  if (!ctx)
    throw new Error(
      'Layers.* components must be used within <Layers.Provider>',
    );
  return ctx;
}
