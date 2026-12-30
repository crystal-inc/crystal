import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { CanvasContextMenuProvider } from '../context/CanvasContextMenuProvider';

/**
 * Renders the popover with the composed action items. The provider stands
 * inside it, so the menu is worked out from the layers as they are when it
 * opens: an edit since they were selected (auto layout added, a frame made a
 * section) leaves the selection as it was. Nothing stays of the card when the
 * selected layers go away under the open menu.
 */
export function Content({ children }: { children: ReactNode }) {
  return (
    <ContextMenu.Content className='empty:hidden'>
      <CanvasContextMenuProvider>{children}</CanvasContextMenuProvider>
    </ContextMenu.Content>
  );
}
