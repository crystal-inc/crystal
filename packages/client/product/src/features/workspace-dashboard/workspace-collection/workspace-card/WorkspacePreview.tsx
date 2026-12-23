import type { WorkspaceSummary } from '@repo/workspace';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';
import { workspacePreviewBackgroundColor } from '@/features/workspace-preview/workspacePreviewBackground';
import { useAppThemeStore } from '@/shared/stores/theme';
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';

/**
 * The card's surface matches its baked preview while the image loads.
 */
export function WorkspacePreview({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  const theme = useAppThemeStore((state) => state.theme);
  return (
    <WorkspacePreviewImage
      key={theme}
      workspaceId={workspace.id}
      // Hover deepens the sheet's own shadow (the page lifts a little toward
      // the hand, the same physical answer the shell's raised tiles give)
      // while the press stays with the link's scale, which this scales along
      // with.
      // The file card: 248 × 156, with the edge of every card.
      className='relative aspect-[248/156] overflow-hidden [box-shadow:var(--app-card-shadow)] transition-shadow duration-200 group-hover:[box-shadow:var(--floating-shadow)] motion-reduce:transition-none'
      style={{
        backgroundColor: workspacePreviewBackgroundColor(theme),
        // The prompt's corners, so the home column keeps one shape.
        borderRadius: WORK_SURFACE_CORNER_RADIUS,
      }}
      // `contain`, so the page is shown whole. `cover` cropped a wide page to
      // the tile's aspect and silently hid whatever sat outside it.
      imageClassName='absolute inset-0 size-full object-contain'
    />
  );
}
