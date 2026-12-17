import type { ReactNode } from 'react';
import { usePrototypePlay } from '@/features/editor/core/hooks/usePrototypePlay';

/**
 * Editing chrome a played prototype has no use for — the layers and the
 * properties panels. While a prototype plays it is hidden (and inert), and it
 * comes back exactly as it was on exit: it stays mounted, so its scroll,
 * sizes and open sections survive the play.
 */
export function HiddenWhilePlaying({ children }: { children: ReactNode }) {
  const { playing } = usePrototypePlay();
  return (
    <div className='contents' hidden={playing} inert={playing}>
      {children}
    </div>
  );
}
