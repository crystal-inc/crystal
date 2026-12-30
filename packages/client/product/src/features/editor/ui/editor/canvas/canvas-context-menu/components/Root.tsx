import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';

/**
 * Root of the canvas context menu compound. Consumers compose `Trigger`,
 * `Content`, and action items as direct children.
 */
export function Root({ children }: { children: ReactNode }) {
  return <ContextMenu>{children}</ContextMenu>;
}
