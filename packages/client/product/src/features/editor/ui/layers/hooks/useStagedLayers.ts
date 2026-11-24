import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';

/**
 * Nodes its canvas is still preparing off screen (a large paste or import).
 * They join the Layers list when they appear on the canvas, not before.
 */
export function useStagedLayers(): {
  readonly isStaged: (id: string) => boolean;
  readonly version: number;
} {
  const session = useOptionalCanvasSession();
  const [version, setVersion] = useState(0);
  useMountEffect(() => {
    if (!session) return;
    const bump = () => setVersion((value) => value + 1);
    let stop: (() => void) | undefined;
    const follow = () => {
      stop?.();
      stop = session.getEngine()?.landings?.subscribe(bump);
      bump();
    };
    follow();
    const stopRenderer = session.subscribeRenderer(follow);
    return () => {
      stopRenderer();
      stop?.();
    };
  });
  return {
    isStaged: (id) => session?.getEngine()?.landings?.isStaged(id) ?? false,
    version,
  };
}
