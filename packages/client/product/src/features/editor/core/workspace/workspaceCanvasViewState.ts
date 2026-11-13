import {
  captureCanvasViewSnapshot,
  type CanvasViewSnapshot,
} from './canvasViewSnapshot';
import type { CanvasSession } from './canvasSession';

/** Canonical view UI state, not a renderer cache. One current session and snapshot per open view. */
export function createWorkspaceCanvasViewState(
  initialPageId?: string,
  initial?: CanvasViewSnapshot,
  initialLayersOpen?: boolean,
) {
  const saved: { current: CanvasViewSnapshot | null } = {
    current: initial ?? null,
  };
  let session: CanvasSession | null = null;
  let layersOpen = initialLayersOpen;
  const listeners = new Set<() => void>();
  const subscribe = (changed: () => void) => {
    listeners.add(changed);
    return () => {
      listeners.delete(changed);
    };
  };
  const notify = () => {
    for (const changed of listeners) changed();
  };
  let pageId: string | null = initialPageId ?? null;
  return {
    saved,
    subscribe,
    layers: {
      subscribe,
      get: () => layersOpen ?? true,
      initialize(open: boolean) {
        layersOpen ??= open;
      },
      set(open: boolean) {
        if (layersOpen === open) return;
        layersOpen = open;
        notify();
      },
    },
    getPageId: () => pageId,
    getSession: () => (session?.binding.isCurrent() ? session : undefined),
    capture() {
      return {
        pageId,
        snapshot: session ? captureCanvasViewSnapshot(session) : saved.current,
        ...(layersOpen === undefined ? {} : { layersOpen }),
      };
    },
    own(current: CanvasSession): () => void {
      session = current;
      pageId = current.binding.state.page.getState().activePageId;
      const releaseViewport = current.binding.state.viewport.subscribe(notify);
      const releaseSelection = current.binding.state.selection.subscribe(
        (next, previous) => {
          if (next.selection !== previous.selection) notify();
        },
      );
      notify();
      return () => {
        releaseViewport();
        releaseSelection();
        if (session !== current) return;
        saved.current = captureCanvasViewSnapshot(current);
        session = null;
        notify();
      };
    },
  };
}
