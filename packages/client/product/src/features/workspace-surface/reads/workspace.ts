import type { WorkspaceMeta } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';

export function createWorkspaceReads(doc: WorkspaceDoc) {
  return {
    async getWorkspaceMeta(): Promise<WorkspaceMeta> {
      const { workspaceId, workspaceName } = doc.getWorkspaceMeta();
      const baseFontSize = doc.tokenStore.getBaseFontSize();
      return { workspaceId, workspaceName, baseFontSize };
    },
  };
}
