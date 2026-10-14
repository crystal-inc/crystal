import type { ReactNode } from 'react';
import type { TeamId } from '@repo/workspace';
import { Folder } from '@repo/ui-kit/icons';
import { ProjectBreadcrumbs } from './ProjectBreadcrumbs';

export function ProjectHeader({
  projectName,
  teamId,
  actions,
}: {
  projectName: string;
  teamId?: TeamId;
  actions?: ReactNode;
}) {
  return (
    <header className='flex shrink-0 flex-col gap-4 px-6 pt-6'>
      <div className='min-w-0'>
        {teamId ? (
          <ProjectBreadcrumbs teamId={teamId} projectName={projectName} />
        ) : null}
        <h1 className='break-words text-title font-semibold text-foreground'>
          {projectName}
        </h1>
      </div>
      {actions ? (
        <div
          role='toolbar'
          aria-label='Project actions'
          className='flex flex-wrap items-center gap-2'
        >
          {actions}
        </div>
      ) : null}
    </header>
  );
}
export function ProjectEmptyState({
  canCreate,
  children,
}: {
  canCreate: boolean;
  children?: ReactNode;
}) {
  return (
    <div className='flex min-h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border p-8 text-center'>
      <span
        aria-hidden='true'
        className='flex size-12 items-center justify-center rounded-xl bg-app-control text-foreground-muted'
      >
        <Folder size={24} />
      </span>
      <h2 className='text-title font-semibold'>No files yet</h2>
      <p className='max-w-sm text-label leading-relaxed text-foreground-muted'>
        {canCreate
          ? 'Use New file above or import a design. Every file you add here belongs to this project.'
          : 'Ask a project admin to add a file or give you edit access.'}
      </p>
      {children}
    </div>
  );
}
