import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';

/**
 * Nodes its canvas is still preparing off screen (a large paste or import),
 * and content an import holds hidden behind its frame. They join the Layers
 * list when they appear on the canvas, not before.
 */
export function useStagedLayers(): {
  readonly isStaged: (id: string) => boolean;
  readonly version: number;
} {
  const session = useOptionalCanvasSession();
  const [version, setVersion] = useState(0);
  useMountEffect(() => {
    const bump = () => setVersion((value) => value + 1);
    const stopImports = pendingImports.subscribe(bump);
    if (!session) return stopImports;
    let stop: (() => void) | undefined;
    const follow = () => {
      stop?.();
      stop = session.getEngine()?.landings?.subscribeStaging(bump);
      bump();
    };
    follow();
    const stopRenderer = session.subscribeRenderer(follow);
    return () => {
      stopImports();
      stopRenderer();
      stop?.();
    };
  });
  const landings = session?.getEngine()?.landings;
  return {
    isStaged: (id) =>
      pendingImports.isHiddenContent(id) || (landings?.isStaged(id) ?? false),
    version,
  };
}
