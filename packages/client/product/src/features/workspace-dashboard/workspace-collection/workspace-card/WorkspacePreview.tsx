import { useState } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import { previewStyle } from '@/shared/utils/workspaceGradient';

export function WorkspacePreview({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const initial = workspace.name.trim().charAt(0).toUpperCase() || 'U';

  return (
    <div className='relative aspect-[16/10] overflow-hidden rounded-2xl bg-app-control ring-1 ring-foreground/[0.06] transition-[transform,box-shadow,--tw-ring-color] duration-200 group-hover:-translate-y-1 group-hover:ring-foreground/10 group-hover:shadow-[0_12px_32px_rgba(0,0,0,0.12)] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0'>
      {workspace.thumbnail && !thumbnailFailed ? (
        <img
          src={workspace.thumbnail}
          alt=''
          loading='lazy'
          decoding='async'
          onError={() => setThumbnailFailed(true)}
          className='absolute inset-0 size-full object-cover'
        />
      ) : (
        <>
          <div
            aria-hidden='true'
            className='absolute inset-0'
            style={previewStyle(workspace.id)}
          />
          <span className='absolute inset-0 flex select-none items-center justify-center font-display text-display-lg font-medium leading-none text-white/55'>
            {initial}
          </span>
        </>
      )}
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent'
      />
    </div>
  );
}
