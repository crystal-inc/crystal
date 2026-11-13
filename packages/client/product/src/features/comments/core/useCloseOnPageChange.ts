import { useMountEffect } from '@repo/shared/react';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useCommentUiStore } from './commentUiStore';

/**
 * Leaving a page closes this view's draft and open thread, so neither comes
 * back stale, and a draft is never posted against the page it was not written on.
 */
export function useCloseOnPageChange(docId: string): void {
  const session = useCanvasSession();
  useMountEffect(() =>
    session.binding.state.page.subscribe((state, previous) => {
      if (state.activePageId === previous.activePageId) return;
      const { open, draft, close } = useCommentUiStore.getState();
      const viewId = session.descriptor.viewId;
      const mine = (at: { docId: string; viewId: string } | null) =>
        at !== null && at.docId === docId && at.viewId === viewId;
      if (mine(open) || mine(draft)) close();
    }),
  );
}
