import type { ReactNode } from 'react';
import { Folder } from '@repo/ui-kit/icons';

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
