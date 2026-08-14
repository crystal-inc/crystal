import type { WorkspaceSummary } from '@repo/workspace';
import { WorkspaceCard } from '../../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../../workspace-collection/WorkspaceGrid';

interface DraftWorkspaceGridProps {
  workspaces: readonly WorkspaceSummary[];
  onNavigate(workspaceId: string): void;
}

export function DraftWorkspaceGrid({
  workspaces,
  onNavigate,
}: DraftWorkspaceGridProps) {
  return (
    <WorkspaceGrid aria-label='Draft workspaces'>
      {workspaces.map((workspace) => (
        <WorkspaceCard
          key={workspace.id}
          workspace={workspace}
          actionSurface={{ kind: 'drafts' }}
          onNavigate={onNavigate}
        />
      ))}
    </WorkspaceGrid>
  );
}
