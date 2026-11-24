import { useMountEffect } from '@repo/shared/react';
import type { CanvasAnimationInstance } from '@repo/renderer';
import {
  agentCanvasWorldPlacement,
  createAgentCanvasAnimations,
} from '@/features/agent/ui/agentCanvasAnimations';
import { createAgentCanvasGeometrySource } from '@/features/agent/ui/agentCanvasGeometry';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import {
  IMPORT_SKELETON_TINTS,
  importSkeletonCatalog,
  importSkeletonClipId,
} from './importSkeletonClip';

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The loading veil over every frame holding an import's place on this canvas,
 * a sheen played by render-core's animation layer over the frame, so it costs
 * no repaint of the frame itself.
 */
export function ImportSkeletonOverlay() {
  const session = useCanvasSession();
  useMountEffect(() => {
    const geometry = createAgentCanvasGeometrySource(session);
    const started = new Map<string, number>();
    const refresh = () => {
      const now = performance.now();
      const ids = pendingImports.placeholderIds();
      for (const id of started.keys())
        if (!ids.includes(id)) started.delete(id);
      const instances: CanvasAnimationInstance[] = [];
      for (const id of ids) {
        const quad = geometry.read(id);
        if (!quad) continue;
        const since = started.get(id) ?? now;
        started.set(id, since);
        instances.push({
          id: `import-skeleton:${id}`,
          generation: 1,
          clipId: importSkeletonClipId(
            Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y),
            Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y),
          ),
          elapsedMs: now - since,
          placement: agentCanvasWorldPlacement(quad),
          tints: IMPORT_SKELETON_TINTS,
          reducedMotion: reducedMotion(),
        });
      }
      animations.set(instances);
    };
    const animations = createAgentCanvasAnimations(
      () => session.getEngine()?.canvasAnimations,
      undefined,
      refresh,
      importSkeletonCatalog,
    );
    const stops = [
      pendingImports.subscribe(refresh),
      geometry.subscribe(refresh),
      session.subscribeRenderer(refresh),
    ];
    refresh();
    return () => {
      for (const stop of stops) stop();
      animations.dispose();
    };
  });
  return null;
}
