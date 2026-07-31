import type { Project, WorkspaceSummary } from '@repo/workspace';
import { workspaceCountLabel } from './workspaceCountLabel';

interface ProjectMetadataProps {
  error: boolean;
  loading: boolean;
  project: Project;
  workspaces: readonly WorkspaceSummary[];
}

export function ProjectMetadata({
  error,
  loading,
  project,
  workspaces,
}: ProjectMetadataProps) {
  return (
    <div className='mt-2.5 min-w-0 px-0.5'>
      <p className='truncate font-display text-title font-medium text-foreground'>
        {project.name}
      </p>
      <p className='truncate text-label text-foreground-subtle'>
        {loading
          ? 'Loading workspaces…'
          : error
            ? 'Preview unavailable'
            : workspaceCountLabel(workspaces.length)}
      </p>
      {!loading && !error && workspaces.length > 0 ? (
        <span className='sr-only'>
          {`Workspaces: ${workspaces.map(({ name }) => name).join(', ')}`}
        </span>
      ) : null}
    </div>
  );
}
