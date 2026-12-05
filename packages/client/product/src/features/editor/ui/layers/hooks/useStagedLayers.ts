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
      const landings = session.getEngine()?.landings;
      let seen = landings?.revision();
      // Progress fires per slice; only a staged-set change moves the rows.
      stop = landings?.subscribe(() => {
        const revision = landings.revision();
        if (revision === seen) return;
        seen = revision;
        bump();
      });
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
  return {
    isStaged: (id) =>
      pendingImports.isHiddenContent(id) ||
      (session?.getEngine()?.landings?.isStaged(id) ?? false),
    version,
  };
}
