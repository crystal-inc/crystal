import { createContext, use, type RefObject } from 'react';
import type { SceneTargetKey } from '@repo/engine/scene';

export interface LayersContextValue {
  state: {
    collapsedKeys: Set<SceneTargetKey>;
    /** Id of the page currently in inline-rename mode, or `null`. Lifted up
     *  to context so the `Section` header's `+` button can both insert a
     *  fresh page and immediately put it in edit mode without `Pages` having
     *  to expose imperative handles. */
    editingPageId: string | null;
    /** Row currently rendering its inline rename input. `null` when idle. */
    renamingNodeId: string | null;
    /**
     * Last layer-panel row the user interacted with (click / shift-click /
     * double-click). Drives "where the F2 rename input opens" when the
     * multi-selection spans several rows — the input lands on the row the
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
  };
  meta: {
    scrollContainerRef: RefObject<HTMLDivElement | null> | null;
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
