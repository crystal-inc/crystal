import type { WorkspaceSummary } from '@repo/workspace';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';

export function WorkspacePreview({ workspace }: { workspace: WorkspaceSummary }) {
  return (
    <WorkspacePreviewImage
      workspaceId={workspace.id}
      placeholder={{ backgroundColor: DEFAULT_WORK_SURFACE_COLOR }}
      // Nothing here answers hover any more: the lift, the cast shadow and the
      // border shift are gone, and the three dots are the card's whole hover
      // vocabulary. The press is answered by the link's scale, which this
      // scales along with.
      className='relative aspect-[16/10] overflow-hidden rounded-md border border-foreground/[0.06]'
      imageClassName='absolute inset-0 size-full object-cover'
    />
  );
}
