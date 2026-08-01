import type { WorkspaceSummary } from '@repo/workspace';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';

export function WorkspacePreview({ workspace }: { workspace: WorkspaceSummary }) {
  return (
    <WorkspacePreviewImage
      workspaceId={workspace.id}
      placeholder={{ backgroundColor: DEFAULT_WORK_SURFACE_COLOR }}
      className='relative aspect-[16/10] overflow-hidden rounded-2xl border border-foreground/[0.06] transition-[transform,box-shadow,border-color] duration-200 group-hover:-translate-y-1 group-hover:border-foreground/10 group-hover:shadow-[0_12px_32px_rgba(0,0,0,0.12)] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0'
      imageClassName='absolute inset-0 size-full object-cover'
    />
  );
}
