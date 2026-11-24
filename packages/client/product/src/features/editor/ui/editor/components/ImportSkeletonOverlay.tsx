import { useMountEffect } from '@repo/shared/react';
import type {
  CanvasAnimationInstance,
  CanvasAnimationPlacement,
} from '@repo/renderer';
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

type Placement = Extract<CanvasAnimationPlacement, { kind: 'world' }>;

/** How long a frame's look takes to follow a change of the frame's box. */
const RESHAPE_MS = 320;

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The loading veil over every frame holding an import's place on this canvas,
 * a sheen played by render-core's animation layer over the frame, so it costs
 * no repaint of the frame itself. A new frame's look fades in; a frame that
 * changes its box (the page frame taking the page's size) eases to it.
 */
export function ImportSkeletonOverlay() {
  const session = useCanvasSession();
  useMountEffect(() => {
    const geometry = createAgentCanvasGeometrySource(session);
    const started = new Map<string, number>();
    const placed = new Map<
      string,
      {
        quad: Placement['quad'];
        move?: { from: Placement['quad']; startMs: number };
      }
    >();
    const refresh = () => {
      const now = performance.now();
      const ids = pendingImports.placeholderIds();
      for (const id of started.keys())
        if (!ids.includes(id)) {
          started.delete(id);
          placed.delete(id);
        }
      const eases =
        session.getEngine()?.canvasAnimations?.supportsInstanceTransitions ===
        true;
      const instances: CanvasAnimationInstance[] = [];
      for (const id of ids) {
        const quad = geometry.read(id);
        if (!quad) continue;
        const since = started.get(id) ?? now;
        started.set(id, since);
        const placement = agentCanvasWorldPlacement(quad);
        const elapsedMs = now - since;
        // A frame that grows, shrinks or moves takes its look along gently.
        const last = placed.get(id);
        const moved =
          last !== undefined &&
          last.quad.some((value, index) => value !== placement.quad[index]);
        const move = moved
          ? { from: last.quad, startMs: elapsedMs }
          : last?.move;
        placed.set(id, { quad: placement.quad, ...(move && { move }) });
        instances.push({
          id: `import-skeleton:${id}`,
          generation: 1,
          clipId: importSkeletonClipId(
            Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y),
            Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y),
          ),
          elapsedMs,
          placement,
          // A drag or resize of the frame carries its veil before the drop.
          followNodeId: id,
          ...(eases &&
            move && {
              placementTransition: {
                from: move.from,
                startMs: move.startMs,
                durationMs: RESHAPE_MS,
              },
            }),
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
