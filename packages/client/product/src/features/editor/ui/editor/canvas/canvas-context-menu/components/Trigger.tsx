import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/**
 * Wraps the canvas children in a `ContextMenu.Trigger`. When no action
 * is eligible (`meta.hasAnyAction === false`), the right-click is
 * intercepted in the capture phase and the browser default is suppressed
 * so the empty menu never opens.
 */
export function Trigger({ children }: { children: ReactNode }) {
  const { meta } = useCanvasContextMenu();

  return (
    <div
      className='absolute inset-0'
      onContextMenuCapture={(e) => {
        if (!meta.hasAnyAction) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <ContextMenu.Trigger className='absolute inset-0'>
        {children}
      </ContextMenu.Trigger>
    </div>
  );
}
