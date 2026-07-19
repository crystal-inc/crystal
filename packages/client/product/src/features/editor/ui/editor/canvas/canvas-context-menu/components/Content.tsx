import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/**
 * Renders the popover with the composed action items. Gated on
 * `meta.hasAnyAction` so an empty menu never appears even if the
 * underlying `ContextMenu` were opened by other means.
 */
export function Content({ children }: { children: ReactNode }) {
  const { meta } = useCanvasContextMenu();
  if (!meta.hasAnyAction) return null;
  return <ContextMenu.Content>{children}</ContextMenu.Content>;
}
