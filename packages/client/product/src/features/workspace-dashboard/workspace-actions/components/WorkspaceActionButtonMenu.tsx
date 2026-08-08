import { ContextMenu } from '@repo/ui-kit/overlays';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import type { WorkspaceActionItemsModel } from '../types';
import { WorkspaceActionItems } from './WorkspaceActionItems';

/**
 * The icon is sized against the button rather than against the icon's own box:
 * the glyph inside `MoreHorizontal` spans roughly two thirds of it, so 20 in a
 * 32px button lands the three dots at the weight the header's other actions
 * wear.
 */
const DOTS_ICON_SIZE = 20;

interface WorkspaceActionButtonMenuProps {
  actionItems: WorkspaceActionItemsModel;
  workspaceName: string;
}

/**
 * The three-dots affordance on a workspace card.
 *
 * `ButtonTrigger` — not `Trigger` — because this opens on a plain left click
 * and anchors to the button. The card's own right-click menu is a separate
 * `ContextMenu` around the card itself.
 */
export function WorkspaceActionButtonMenu({
  actionItems,
  workspaceName,
}: WorkspaceActionButtonMenuProps) {
  return (
    <div className='absolute right-2 top-2 z-10'>
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label={`Actions for ${workspaceName}`}
          className='flex size-8 items-center justify-center rounded-lg bg-app-control/90 text-foreground opacity-0 shadow-sm transition-opacity hover:bg-app-control-hover focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 group-hover:opacity-100'
        >
          <MoreHorizontal size={DOTS_ICON_SIZE} aria-hidden />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <WorkspaceActionItems {...actionItems} />
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
