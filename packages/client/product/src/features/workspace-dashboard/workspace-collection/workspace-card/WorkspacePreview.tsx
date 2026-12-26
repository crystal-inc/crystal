import type { WorkspaceSummary } from '@repo/workspace';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';
import { workspacePreviewBackgroundColor } from '@/features/workspace-preview/workspacePreviewBackground';
import { useAppThemeStore } from '@/shared/stores/theme';

/**
 * The white card of a file, on its tray. Its surface matches its baked preview while the image loads.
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
      // The edge is drawn over the picture, which would cover an inset one.
      className="relative aspect-[248/156] overflow-hidden rounded-[inherit] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] after:[box-shadow:var(--app-control-shadow)]"
      style={{ backgroundColor: workspacePreviewBackgroundColor(theme) }}
      // `contain`, so the page is shown whole. `cover` cropped a wide page to
      // the tile's aspect and silently hid whatever sat outside it.
      imageClassName='absolute inset-0 size-full object-contain'
    />
  );
}
