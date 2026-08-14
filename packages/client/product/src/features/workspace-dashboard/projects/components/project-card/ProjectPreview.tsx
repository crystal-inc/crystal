import type { Project, WorkspaceSummary } from '@repo/workspace';
import { previewStyle } from '@/shared/utils/workspaceGradient';
import { WorkspacePreviewImage } from '../../../workspace-collection/workspace-card/WorkspacePreviewImage';

interface ProjectPreviewProps {
  error: boolean;
  loading: boolean;
  project: Project;
  workspaces: readonly WorkspaceSummary[];
}

export function ProjectPreview({
  error,
  loading,
  project,
  workspaces,
}: ProjectPreviewProps) {
  return (
    <div className='relative aspect-[16/10] overflow-hidden rounded-2xl bg-app-control ring-1 ring-foreground/[0.06]'>
      {loading ? (
        <div
          role='status'
          aria-label={`Loading ${project.name} workspace previews`}
          className='absolute inset-0 animate-pulse bg-app-control motion-reduce:animate-none'
        />
      ) : error ? (
        <div className='absolute inset-0 flex items-center justify-center px-4 text-center text-section-label text-foreground-muted'>
          Workspace preview unavailable
        </div>
      ) : workspaces.length === 0 ? (
        <div
          aria-hidden='true'
          className='absolute inset-0'
          style={previewStyle(project.id)}
        >
          <span className='absolute inset-0 flex items-center justify-center font-display text-display-lg font-medium text-white/55'>
            {project.name.trim().charAt(0).toUpperCase() || 'P'}
          </span>
        </div>
      ) : (
        <div
          aria-hidden='true'
          className='absolute inset-0 flex gap-px bg-app-surface p-2'
        >
          {workspaces.map((workspace) => (
            <ProjectWorkspacePreview key={workspace.id} workspace={workspace} />
          ))}
        </div>
      )}
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent'
      />
    </div>
  );
}

function ProjectWorkspacePreview({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <WorkspacePreviewImage
      workspaceId={workspace.id}
      placeholder={previewStyle(workspace.id)}
      className='min-w-0 flex-1 rounded-lg'
      imageClassName='size-full object-cover'
    />
  );
}
