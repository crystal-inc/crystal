import type { WorkspaceSummary } from '@repo/workspace';
import { WorkspaceCard } from '../../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../../workspace-collection/WorkspaceGrid';

interface ProjectWorkspaceGridProps {
  projectName: string;
  workspaces: readonly WorkspaceSummary[];
  onNavigate(workspaceId: string): void;
}

export function ProjectWorkspaceGrid({
  projectName,
  workspaces,
  onNavigate,
}: ProjectWorkspaceGridProps) {
  return (
    <WorkspaceGrid aria-label={`${projectName} workspaces`}>
      {workspaces.map((workspace) => (
        <WorkspaceCard
          key={workspace.id}
          workspace={workspace}
          actionSurface={{ kind: 'project' }}
          onNavigate={onNavigate}
        />
      ))}
    </WorkspaceGrid>
  );
}
