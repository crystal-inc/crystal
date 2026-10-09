import { captureSelectionSnapshot } from './captureSelection';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { SceneGeometryProjection } from '@repo/renderer';
import { useOptionalCanvasSession } from './CanvasSessionContext';
import { mainCanvasViewState } from '../engine/canvasStateBinding';

/** Shared picker intent, with placement/selection and text measurement owned by the clicked view. */
export function useCanvasImagePlacement() {
  const session = useOptionalCanvasSession();
  const ports = session?.binding.state ?? mainCanvasViewState;
  const x = useStore(ports.viewport, (state) => state.x);
  const y = useStore(ports.viewport, (state) => state.y);
  const scale = useStore(ports.viewport, (state) => state.scale);
  const originX = useStore(ports.viewportSize, (state) => state.originX);
  const originY = useStore(ports.viewportSize, (state) => state.originY);
  const projection = useMemo(
    () =>
      session
        ? new SceneGeometryProjection({
            getTextLayoutMetrics: session.getTextLayoutMetricsProvider,
          })
        : undefined,
    [session],
  );
  return {
    session,
    viewport: { x, y, scale },
    originX,
    originY,
    projection,
    select: ports.selection.getState().select,
    context: () =>
      session
        ? {
            doc: session.document,
            page: session.binding.getPage(),
            graph: session.binding.getGraph(),
            captureSelection: () =>
              captureSelectionSnapshot(ports.selection.getState()),
          }
        : undefined,
  };
}
