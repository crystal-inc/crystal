import {
  captureCanvasViewSnapshot,
  type CanvasViewSnapshot,
} from './canvasViewSnapshot';
import type { CanvasSession } from './canvasSession';

/** Canonical view UI state, not a renderer cache. One current session and snapshot per open view. */
export function createWorkspaceCanvasViewState(initialPageId?: string) {
  const saved: { current: CanvasViewSnapshot | null } = { current: null };
  let session: CanvasSession | null = null;
  let pageId: string | null = initialPageId ?? null;
  return {
    saved,
    getPageId: () => pageId,
    getSession: () => (session?.binding.isCurrent() ? session : undefined),
    capture() {
      return {
        pageId,
        snapshot: session ? captureCanvasViewSnapshot(session) : saved.current,
      };
    },
    own(current: CanvasSession): () => void {
      session = current;
      pageId = current.binding.state.page.getState().activePageId;
      return () => {
        if (session !== current) return;
        saved.current = captureCanvasViewSnapshot(current);
        session = null;
      };
    },
  };
}
