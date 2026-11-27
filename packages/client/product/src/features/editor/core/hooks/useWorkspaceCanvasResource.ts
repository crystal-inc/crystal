import { useCallback, useState, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import type { WorkspaceCanvasRequest } from '../workspace/workspaceCanvasContent';

/** Stable view state survives missing/replaced canonical Page instances. */
export function useWorkspaceCanvasResource(request: WorkspaceCanvasRequest) {
  const document = useWorkspaceDoc();
  const [pageId, setPageId] = useState(
    () =>
      request.pageId ??
      request.viewState.getPageId() ??
      document.getUserPages()[0]?.id ??
      null,
  );
  const saved = request.viewState.saved;
  const page = useSyncExternalStore(
    useCallback((changed) => document.subscribePages(changed), [document]),
    () =>
      pageId
        ? (document.getPage(pageId) ?? null)
        : (document.getUserPages()[0] ?? null),
  );
  const [resource, setResource] = useState({ page, generation: 0 });
  if (pageId === null && page) setPageId(page.id);
  // React's render-time adjustment resets only the derived session, never the view identity.
  if (resource.page !== page)
    setResource({ page, generation: resource.generation + 1 });
  return { page, saved, generation: resource.generation };
}
