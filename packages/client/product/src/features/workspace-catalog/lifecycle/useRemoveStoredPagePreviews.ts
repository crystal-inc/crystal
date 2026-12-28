import { useMountEffect } from '@repo/shared/react';
import type { PagePreviewRepository, WorkspaceId } from '@repo/workspace';
import { removeStoredPagePreviews } from '../compatibility/page-previews/index';

/** Removes, once per mount, the page pictures stored for a file. Best-effort. */
export function useRemoveStoredPagePreviews(
  repository: PagePreviewRepository,
  workspaceId: WorkspaceId,
) {
  useMountEffect(() => {
    void removeStoredPagePreviews(repository, workspaceId).catch(
      (error: unknown) =>
        console.warn('[page-previews] stored pictures were not removed', error),
    );
  });
}
