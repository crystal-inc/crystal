import {
  captureCanvasViewSnapshot,
  type CanvasViewSnapshot,
} from './canvasViewSnapshot';
import type { CanvasSession } from './canvasSession';

/** Canonical view UI state, not a renderer cache. One current session and snapshot per open view. */
export function createWorkspaceCanvasViewState(
  initialPageId?: string,
  initial?: CanvasViewSnapshot,
  initialTitle?: string,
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
  let metadata = { title: initialTitle ?? '' };
  const metadataListeners = new Set<() => void>();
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
    getMetadata: () => metadata,
    subscribeMetadata(changed: () => void) {
      metadataListeners.add(changed);
      return () => {
        metadataListeners.delete(changed);
      };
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
      const updateTitle = () => {
        if (session !== current || pageId === null) return;
        const title = current.document.getPage(pageId)?.name;
        if (!title || title === metadata.title) return;
        metadata = { title };
        for (const changed of metadataListeners) changed();
      };
      const releaseTitle = current.document.subscribePages(updateTitle);
      updateTitle();
      const releaseViewport = current.binding.state.viewport.subscribe(notify);
      const releaseSelection = current.binding.state.selection.subscribe(
        (next, previous) => {
          if (next.selection !== previous.selection) notify();
        },
      );
      notify();
      return () => {
        releaseTitle();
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
