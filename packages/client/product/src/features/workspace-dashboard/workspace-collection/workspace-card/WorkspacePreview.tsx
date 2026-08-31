import type { WorkspaceSummary } from '@repo/workspace';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';
import { APP_CORNER_CLASS } from '@/shared/app-shell';

/**
 * The card's picture: a WHITE sheet carrying the baked page, lifted off the
 * shell by its own shadow.
 *
 * White rather than the canvas colour, and a shadow rather than a hairline
 * box. Painted in the canvas's own near-white with a ring around it, the tile
 * read as a grey slab on an equally near-white shell — a panel with something
 * in it, rather than a page lying on a desk. The shadow is what separates the
 * two whites, exactly as it does for the editor's own work surface.
 */
export function WorkspacePreview({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <WorkspacePreviewImage
      workspaceId={workspace.id}
      // Hover deepens the sheet's own shadow — the page lifts a little toward
      // the hand, the same physical answer the shell's raised tiles give —
      // while the press stays with the link's scale, which this scales along
      // with.
      className={`relative aspect-[4/3] overflow-hidden ${APP_CORNER_CLASS} bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06),0_4px_12px_-4px_rgba(0,0,0,0.10)] transition-shadow duration-200 group-hover:shadow-[0_1px_2px_rgba(0,0,0,0.07),0_12px_28px_-8px_rgba(0,0,0,0.18)] motion-reduce:transition-none`}
      // `contain`, so the page is shown whole. `cover` cropped a wide page to
      // the tile's aspect and silently hid whatever sat outside it.
      imageClassName='absolute inset-0 size-full object-contain'
    />
  );
}
