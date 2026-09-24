import type { WorkspaceSummary } from '@repo/workspace';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';
import { APP_CORNER_CLASS } from '@/shared/app-shell';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useAppThemeStore } from '@/shared/stores/theme';

/**
 * The card's surface matches the canvas while its baked preview loads.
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
      // Hover deepens the sheet's own shadow — the page lifts a little toward
      // the hand, the same physical answer the shell's raised tiles give —
      // while the press stays with the link's scale, which this scales along
      // with.
      className={`relative aspect-[4/3] overflow-hidden ${APP_CORNER_CLASS} shadow-[0_1px_2px_rgba(0,0,0,0.06),0_4px_12px_-4px_rgba(0,0,0,0.10)] transition-shadow duration-200 group-hover:shadow-[0_1px_2px_rgba(0,0,0,0.07),0_12px_28px_-8px_rgba(0,0,0,0.18)] motion-reduce:transition-none`}
      style={{
        backgroundColor: resolveWorkSurfaceColor(
          DEFAULT_WORK_SURFACE_COLOR,
          theme,
        ),
      }}
      // `contain`, so the page is shown whole. `cover` cropped a wide page to
      // the tile's aspect and silently hid whatever sat outside it.
      imageClassName='absolute inset-0 size-full object-contain'
    />
  );
}
