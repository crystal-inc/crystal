import type { PagePreviewRepository, WorkspaceId } from '@repo/workspace';

/**
 * Earlier releases stored a picture of every page of a local file and dropped
 * a deleted page's picture with it. No screen shows them, so opening the file
 * removes what is stored: a picture never outlives its page.
 */
export async function removeStoredPagePreviews(
  repository: PagePreviewRepository,
  workspaceId: WorkspaceId,
): Promise<void> {
  // A file without pictures is only read, never written, on each open.
  if (!repository.retain || !(await repository.list(workspaceId)).length)
    return;
  await repository.retain(workspaceId, []);
}
