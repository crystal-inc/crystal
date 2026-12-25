import { useWorkspaceName } from '@/features/editor/core/hooks/useWorkspace';
import {
  useOptionalWorkspaceCatalog,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useProjectSummary } from '@/features/workspace-dashboard/projects/queries/useProjectSummary';
import { SidebarPlusButton } from '@/shared/app-shell/sidebar/SidebarPlusButton';
import type { ProjectId, WorkspaceLocation } from '@repo/workspace';
import { useNewFile } from '../shell/useNewFile';

/** Creates a file beside the open one: in its project, or in the drafts. */
export function NewFileButton({ openId }: { openId: string | null }) {
  const { project, pending } = useWorkspaceName(openId);
  const userId = useOptionalWorkspaceCatalog()?.identity.userId;
  if (pending) return null;
  if (project) return <NewProjectFileButton projectId={project.id} />;
  return userId ? <CreateButton location={{ kind: 'draft', userId }} /> : null;
}

function NewProjectFileButton({ projectId }: { projectId: ProjectId }) {
  const summary = useProjectSummary(projectId);
  if (!summary?.canCreate) return null;
  return <CreateButton location={summary.location} origin={summary.origin} />;
}

function CreateButton({
  location,
  origin,
}: {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
}) {
  const { createFile, pending } = useNewFile(location, origin);
  return (
    <SidebarPlusButton
      label='New file'
      disabled={pending}
      onClick={() => createFile()}
    />
  );
}
