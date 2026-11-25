import { useMountEffect } from '@repo/shared/react';
import { createAgentCanvasAnimations } from '@/features/agent/ui/agentCanvasAnimations';
import { createAgentCanvasGeometrySource } from '@/features/agent/ui/agentCanvasGeometry';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';
import { usePageCanvasBackground } from '@/features/editor/core/hooks/usePageCanvasBackground';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import {
  importSkeletonCatalog,
  importSkeletonTints,
} from './importSkeletonClip';
import { createImportSkeletonVeil } from './importSkeletonVeil';

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The loading veil over every frame holding an import's place on this canvas,
 * toned for the canvas colour it sits on. A change of that colour (theme,
 * page background) draws the veil anew in the new tone.
 */
export function ImportSkeletonOverlay() {
  const { background } = usePageCanvasBackground();
  const { theme } = useTheme();
  const tints = importSkeletonTints(
    resolveWorkSurfaceColor(background.color, theme),
  );
  return <ImportSkeletonVeil key={tints.join(':')} tints={tints} />;
}

/**
 * Played by render-core's animation layer over each frame, so it costs no
 * repaint of the frame itself.
 */
function ImportSkeletonVeil({ tints }: { tints: readonly number[] }) {
  const session = useCanvasSession();
  useMountEffect(() => {
    const geometry = createAgentCanvasGeometrySource(session);
    const veil = createImportSkeletonVeil(
      {
        placeholderIds: () => pendingImports.placeholderIds(),
        readQuad: (id) => geometry.read(id),
        showing: () => session.binding.getGraph(),
        transitions: () =>
          session.getEngine()?.canvasAnimations?.supportsInstanceTransitions ===
          true,
        reducedMotion,
        publish: (instances) => animations.set(instances),
        now: () => performance.now(),
        later(delayMs, refresh) {
          const timer = setTimeout(refresh, delayMs + 16);
          return () => clearTimeout(timer);
        },
      },
      tints,
    );
    const animations = createAgentCanvasAnimations(
      () => session.getEngine()?.canvasAnimations,
      undefined,
      veil.refresh,
      importSkeletonCatalog,
    );
    const stops = [
      pendingImports.subscribe(veil.refresh),
      geometry.subscribe(veil.refresh),
      session.subscribeRenderer(veil.refresh),
    ];
    veil.refresh();
    return () => {
      veil.dispose();
      for (const stop of stops) stop();
      animations.dispose();
    };
  });
  return null;
}
