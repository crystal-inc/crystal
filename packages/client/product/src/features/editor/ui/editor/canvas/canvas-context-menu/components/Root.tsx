import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { CanvasContextMenuProvider } from '../context/CanvasContextMenuProvider';

/**
 * Root of the canvas context menu compound. Sets up the underlying
 * `<ContextMenu>` and the provider that derives state/actions/meta from
 * the current selection. Consumers compose `Trigger`, `Content`, and
 * action items as direct children.
 */
export function Root({ children }: { children: ReactNode }) {
  return (
    <ContextMenu appearance='toolbar'>
      <CanvasContextMenuProvider>{children}</CanvasContextMenuProvider>
    </ContextMenu>
  );
}
