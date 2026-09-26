import { WorkspaceDoc } from '@repo/workspace';
import type { WorkspacePreviewSource } from './types';

/**
 * Opens workspaces for preview repair. It never seeds: an empty document has
 * nothing to render, and a local seed would later merge into the server's.
 */
export function createWorkspacePreviewSource(): WorkspacePreviewSource {
  return {
    open: (workspaceId) =>
      WorkspaceDoc.open({
        workspaceId,
        onFreshDocument: async () => 'await-authority',
      }),
  };
}
