import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Wraps the canvas children in a `ContextMenu.Trigger`. Every action works on
 * the selected layers, so without one the right-click is intercepted in the
 * capture phase and the browser default is suppressed: the empty menu never
 * opens.
 */
export function Trigger({ children }: { children: ReactNode }) {
  const ports = useCanvasPorts();

  return (
    <div
      className='absolute inset-0'
      onContextMenuCapture={(e) => {
        const { graph } = ports.scene.getState();
        const ids = sceneSelectionNodeIds(ports.selection.getState().selection);
        if (![...ids].some((id) => graph?.getNode(id))) {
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
