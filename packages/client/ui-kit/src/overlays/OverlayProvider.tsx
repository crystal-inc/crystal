import {
  createContext,
  use,
  useState,
  type ReactNode,
  type PointerEventHandler,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { FloatingTree, FloatingNode, FloatingPortal } from './floating';
import {
  createOverlayInteractions,
  type OverlayInteractions,
} from './overlayInteractions';

export const OverlayInteractionsContext =
  createContext<OverlayInteractions | null>(null);

/** One ownership scope for application portals, shared by all canvas views. */
export function OverlayProvider({ children }: { children: ReactNode }) {
  const [interactions] = useState(createOverlayInteractions);
  useMountEffect(() => () => interactions.dispose());
  return (
    <OverlayInteractionsContext value={interactions}>
      <FloatingTree>{children}</FloatingTree>
    </OverlayInteractionsContext>
  );
}

/** Keeps portaled child surfaces in Floating UI's logical overlay tree. */
export function OverlayPortal({
  nodeId,
  children,
}: {
  nodeId: string | undefined;
  children: ReactNode;
}) {
  return (
    <FloatingNode id={nodeId}>
      <FloatingPortal>{children}</FloatingPortal>
    </FloatingNode>
  );
}

/** Place on the interaction surface, before its native input listeners run. */
export function useOverlayDismissCapture(): {
  onPointerDownCapture: PointerEventHandler<HTMLElement>;
} {
  const interactions = use(OverlayInteractionsContext);
  return {
    onPointerDownCapture(event) {
      // React portals bubble through their logical parent, not their DOM parent.
      if (
        event.target instanceof Node &&
        event.currentTarget.contains(event.target)
      ) {
        if (interactions?.dismissCanvasPress(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
    },
  };
}
