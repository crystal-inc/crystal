import type {
  ComponentIndexReader,
  LocalScene,
  SceneGraphLike,
} from '@repo/engine/scene';
import { settledSceneGraph } from '@repo/renderer';
import {
  createInstanceTextLayoutProjection,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
} from '@repo/renderer/geometry-projection';
import { resolvedInstanceGeometryGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { PrototypeScreenSize } from './prototypeStage';

/**
 * The size a screen is laid out at. Its stored box can lag that: the canvas
 * keeps the layout of received content off the document, and an instance takes
 * its size from its component. Read as the page settles, without any overlay:
 * the player's own hides every screen that is not on show. `null` when the
 * layout cannot be resolved.
 */
export function measurePrototypeScreen(
  frameId: string,
  page: {
    readonly pageId: string;
    readonly graph: SceneGraphLike;
    readonly localScene: LocalScene;
    readonly components: ComponentIndexReader;
    readonly textMetrics: TextLayoutMetricsProvider | null;
  },
): PrototypeScreenSize | null {
  const textProjection = createInstanceTextLayoutProjection(
    page.textMetrics,
    MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  );
  const laidOut = resolvedInstanceGeometryGraph({
    pageId: page.pageId,
    graph: settledSceneGraph(page.graph, page.localScene),
    components: page.components,
    textProjection,
  });
  const screen = laidOut.getNode(frameId);
  if (
    !screen ||
    textProjection?.deferredInstanceIds.size ||
    textProjection?.refusedKeys.size ||
    laidOut.rejectedInstanceId()
  )
    return null;
  return screen.components.transform;
}
