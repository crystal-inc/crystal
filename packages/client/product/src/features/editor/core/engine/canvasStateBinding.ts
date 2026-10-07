import type { StoreApi } from 'zustand';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { useSceneStore } from '../stores/scene';
import { useSelectionStore } from '../stores/selection';
import { useViewportStore } from '../stores/viewport';
import { useFrameLockStore } from '../stores/frameLock';
import { useActivePageStore } from '../stores/activePage';
import { useEditingStore } from '../stores/editing';
import { useCanvasViewportSizeStore } from '../stores/canvasViewportSize';
import { useRendererStatusStore } from '../stores/rendererStatus';

type StatePort<Store> = Pick<
  Store,
  Extract<keyof Store, 'getState' | 'getInitialState' | 'subscribe'>
>;

/** Session-owned ports. Shared tools, theme and preferences remain product-owned. */
export interface CanvasViewStatePorts {
  readonly scene: StatePort<typeof useSceneStore>;
  readonly selection: StatePort<typeof useSelectionStore>;
  readonly viewport: StatePort<typeof useViewportStore>;
  readonly locks: StatePort<typeof useFrameLockStore>;
  readonly page: StatePort<typeof useActivePageStore>;
  readonly editing: StatePort<typeof useEditingStore>;
  readonly viewportSize: StatePort<typeof useCanvasViewportSizeStore>;
  readonly rendererStatus: StatePort<typeof useRendererStatusStore>;
}

/** Transitional main ports; constructing a session does not allocate another store. */
export const mainCanvasViewState: CanvasViewStatePorts = {
  scene: useSceneStore,
  selection: useSelectionStore,
  viewport: useViewportStore,
  locks: useFrameLockStore,
  page: useActivePageStore,
  editing: useEditingStore,
  viewportSize: useCanvasViewportSizeStore,
  rendererStatus: useRendererStatusStore,
};

export interface CanvasStateBinding {
  readonly document: WorkspaceDoc;
  readonly state: CanvasViewStatePorts;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  getGraph(): SceneGraph;
  getPage(): WorkspacePage;
}

/**
 * Canonical view-local state retained when a main publication changes owner.
 * Validity: this view's document scope and registration. Capacity: these eight ports only.
 * Observation reuses the existing contributing-store subscriptions; it adds none.
 */
function ownMainState<State>(
  source: Pick<StoreApi<State>, 'getState' | 'getInitialState' | 'subscribe'>,
  isCurrent: () => boolean,
) {
  const initial = source.getState();
  let value = initial;
  return {
    getInitialState: () => initial,
    getState(): State {
      if (isCurrent()) value = source.getState();
      return value;
    },
    subscribe(listener: (state: State, previous: State) => void): () => void {
      return source.subscribe((state, previous) => {
        if (!isCurrent()) return;
        value = state;
        listener(state, previous);
      });
    },
  };
}

export function ownCanvasViewState(
  source: CanvasViewStatePorts,
  isCurrent: () => boolean,
): CanvasViewStatePorts {
  return {
    scene: ownMainState(source.scene, isCurrent),
    selection: ownMainState(source.selection, isCurrent),
    viewport: ownMainState(source.viewport, isCurrent),
    locks: ownMainState(source.locks, isCurrent),
    page: ownMainState(source.page, isCurrent),
    editing: ownMainState(source.editing, isCurrent),
    viewportSize: ownMainState(source.viewportSize, isCurrent),
    rendererStatus: ownMainState(source.rendererStatus, isCurrent),
  };
}
