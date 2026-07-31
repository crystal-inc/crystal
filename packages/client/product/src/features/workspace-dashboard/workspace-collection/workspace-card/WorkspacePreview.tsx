import { useState } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import { useWorkspacePreviewVisibility } from './useWorkspacePreviewVisibility';

export function WorkspacePreview({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const { preview, targetRef } = useWorkspacePreviewVisibility(workspace.id);
  const src = preview?.src ?? null;
  const displayedSrc = src !== null && failedSrc !== src ? src : null;

  return (
    <div
      ref={targetRef}
      className='relative aspect-[16/10] overflow-hidden rounded-2xl border border-foreground/[0.06] transition-[transform,box-shadow,border-color] duration-200 group-hover:-translate-y-1 group-hover:border-foreground/10 group-hover:shadow-[0_12px_32px_rgba(0,0,0,0.12)] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0'
      style={
        displayedSrc
          ? undefined
          : { backgroundColor: DEFAULT_WORK_SURFACE_COLOR }
      }
    >
      {displayedSrc ? (
        <img
          src={displayedSrc}
          alt=''
          loading='lazy'
          decoding='async'
          onError={() => setFailedSrc(displayedSrc)}
          className='absolute inset-0 size-full object-cover'
        />
      ) : (
        <div
          aria-hidden='true'
          className='absolute inset-0 animate-pulse motion-reduce:animate-none'
          style={{ backgroundColor: DEFAULT_WORK_SURFACE_COLOR }}
        />
      )}
    </div>
  );
}
