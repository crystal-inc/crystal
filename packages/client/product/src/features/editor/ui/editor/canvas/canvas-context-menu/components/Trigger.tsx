import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { usePresenting } from '@/features/editor/core/hooks';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/**
 * Wraps the canvas children in a `ContextMenu.Trigger`. When no action
 * is eligible (`meta.hasAnyAction === false`), the right-click is
 * intercepted in the capture phase and the browser default is suppressed
 * so the empty menu never opens. A presented canvas (a prototype played) is
 * not edited, so it opens no menu either.
 */
export function Trigger({ children }: { children: ReactNode }) {
  const { meta } = useCanvasContextMenu();
  const presenting = usePresenting();

  return (
    <div
      className='absolute inset-0'
      onContextMenuCapture={(e) => {
        if (!meta.hasAnyAction || presenting) {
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
