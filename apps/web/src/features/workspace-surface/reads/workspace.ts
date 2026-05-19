import type { WorkspaceMeta } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';

export function createWorkspaceReads(doc: WorkspaceDoc) {
  return {
    async getWorkspaceMeta(): Promise<WorkspaceMeta> {
      const meta = doc.ydoc.getMap<unknown>('meta');
      const workspaceId = (meta.get('workspaceId') as string | undefined) ?? '';
      const workspaceName = (meta.get('workspaceName') as string | undefined) ?? 'Untitled';
      const baseFontSize = doc.variableStore.getBaseFontSize();
      return { workspaceId, workspaceName, baseFontSize };
    },
  };
}
