import type { WorkspaceId } from '@repo/workspace';
import type { Theme } from '@/shared/types/theme';

export const workspacePreviewQueryKeys = {
  all: ['workspace-preview'] as const,
  workspace: (workspaceId: WorkspaceId) =>
    ['workspace-preview', 'detail', workspaceId] as const,
  detail: (workspaceId: WorkspaceId, theme: Theme) =>
    ['workspace-preview', 'detail', workspaceId, theme] as const,
  consumer: (workspaceId: WorkspaceId, theme: Theme) =>
    JSON.stringify([workspaceId, theme]),
};
