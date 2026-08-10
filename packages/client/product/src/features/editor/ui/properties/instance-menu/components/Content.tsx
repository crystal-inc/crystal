import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';

/**
 * The menu panel. Unlike the canvas menu it is never gated on having an
 * eligible action: this menu hangs off a button the user pressed on a known
 * instance, so it always has Detach to offer and greys the rest.
 */
export function Content({ children }: { children: ReactNode }) {
  return <ContextMenu.Content>{children}</ContextMenu.Content>;
}
