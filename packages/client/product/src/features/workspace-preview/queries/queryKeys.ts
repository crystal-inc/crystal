import type { WorkspaceId } from '@repo/workspace';

export const workspacePreviewQueryKeys = {
  all: ['workspace-preview'] as const,
  detail: (workspaceId: WorkspaceId) =>
    ['workspace-preview', 'detail', workspaceId] as const,
};
