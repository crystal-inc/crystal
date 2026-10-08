import { SceneGeometryProjection } from '@repo/renderer';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useCanvasPorts } from './useCanvasState';
import { captureSelectionSnapshot } from '../workspace/captureSelection';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useSceneGraph } from './useSelectedScene';
import { findScenePage } from '../engine/scenePage';
/** One captured document/Page/graph for queued operation callbacks. */
export function useWorkspaceSceneContext() {
  const ports = useCanvasPorts();
  const session = useOptionalCanvasSession();
  // Keep the immutable source store snapshot; materialize history targets only on an edit.
  const selection = ports.selection.getState();
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const page = graph ? findScenePage(doc, graph) : undefined;
  return graph && page
    ? {
        doc,
        graph,
        page,
        geometryProjection: session
          ? new SceneGeometryProjection({
              getTextLayoutMetrics: () =>
                session.getTextLayoutMetricsProvider(),
            })
          : undefined,
        captureSelection: () => captureSelectionSnapshot(selection),
      }
    : undefined;
}
