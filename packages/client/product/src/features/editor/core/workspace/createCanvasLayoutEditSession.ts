import { LayoutLiveEditSession, SceneGeometryProjection } from '@repo/renderer';
import type { useCanvasRuntime } from '../hooks/useCanvasRuntime';

type LayoutEditOwner = Pick<
  ReturnType<typeof useCanvasRuntime>,
  'session' | 'capturePropertyEditState' | 'getLocalScene'
>;

/** Capture one document/view owner for both live previews and discrete layout edits. */
export function createCanvasLayoutEditSession({
  session,
  capturePropertyEditState,
  getLocalScene,
}: LayoutEditOwner): LayoutLiveEditSession | null {
  const localScene = getLocalScene();
  const state = capturePropertyEditState();
  if (!localScene || !state) return null;
  return new LayoutLiveEditSession({
    state,
    localScene,
    presence: session?.presence,
    ...(session
      ? {
          projection: new SceneGeometryProjection({
            getTextLayoutMetrics: session.getTextLayoutMetricsProvider,
          }),
        }
      : {}),
  });
}
