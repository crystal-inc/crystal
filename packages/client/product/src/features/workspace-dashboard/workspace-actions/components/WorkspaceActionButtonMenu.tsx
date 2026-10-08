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
 * BOTH triggers, on one menu. `ButtonTrigger` is what the dots are for — a
 * plain left click, anchored to the button — but the button also has to answer
 * a right click, or the browser's own context menu opens on top of a workspace
 * card. `Trigger` wraps it for exactly that, and anchors at the cursor.
 *
 * They write the same position reference, so whichever gesture opened the menu
 * last decides where it sits — which is the right answer for each of them. A
 * right click cannot toggle the menu shut on the way in: the secondary button
 * dispatches `contextmenu` and then `auxclick`, never `click`, so the button's
 * own open/close handler never sees it.
 *
 * The card's right-click menu is a separate `ContextMenu` around the card, and
 * the dots are a DOM sibling of it rather than a descendant — so a right click
 * here opens this menu and only this menu.
 */
export function WorkspaceActionButtonMenu({
  actionItems,
  workspaceName,
}: WorkspaceActionButtonMenuProps) {
  return (
    <div className='absolute right-2 top-2 z-10'>
      <ContextMenu>
        <ContextMenu.Trigger>
          <ContextMenu.ButtonTrigger
            label={`Actions for ${workspaceName}`}
            className='flex size-8 items-center justify-center rounded-[12px] bg-app-control/90 text-foreground opacity-0 shadow-sm transition-opacity hover:bg-app-control-hover focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 group-hover:opacity-100'
          >
            <MoreHorizontal size={DOTS_ICON_SIZE} aria-hidden />
          </ContextMenu.ButtonTrigger>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <WorkspaceActionItems {...actionItems} />
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
