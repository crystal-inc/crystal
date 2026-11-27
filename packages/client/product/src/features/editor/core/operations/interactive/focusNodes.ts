import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '../../engine/canvasStateBinding';
import { getUnionWorldBounds } from '@repo/engine/geometry';
import type { LocalScene } from '@repo/engine/scene';
import type { CanvasStateProvider } from '@repo/renderer';
import {
  effectiveSceneGraph,
  resolvedInstanceGeometryGraph,
} from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import {
  createInstanceTextLayoutProjection,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
} from '@repo/renderer/geometry-projection';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { focusBounds } from './focusBounds';

export interface FocusNodesGeometrySource {
  readonly state: Pick<
    CanvasStateProvider,
    'getGraph' | 'getActivePageId' | 'getComponentIndex'
  >;
  getLocalScene(): LocalScene | null;
  getTextLayoutMetricsProvider(): TextLayoutMetricsProvider | null;
}

/**
 * The caller supplies its view geometry to include drawn layout, previews and measured instances.
 * Canonical geometry is used when that view has no matching renderer projection.
 *
 * Animate the canvas viewport to fit `ids` (world-space union) at ~80%
 * of the canvas. Mirror of `createPresetFrameFromViewport`'s session-state
 * pattern: read viewport-side state, delegate to engine primitives, write
 * back via the viewport store's `animateTo`.
 *
 * This function's own job is the RESOLUTION — ids to a world rectangle; the framing itself belongs
 * to `focusBounds`, which callers holding a rectangle already (a projected overlay, a measured
 * region) reach for directly.
 *
 * Answers whether it moved the camera. No-ops when:
 *   - `ids` is empty,
 *   - no node in `ids` resolves to a non-degenerate bounds,
 *   - canvas size is not yet measured (zero width or height).
 */
export function focusNodes(
  ids: readonly string[],
  ports: CanvasViewStatePorts = mainCanvasViewState,
  geometry?: FocusNodesGeometrySource | null,
): boolean {
  if (ids.length === 0) return false;
  const graph = ports.scene.getState().graph;
  if (!graph) return false;
  const source = geometry?.state.getGraph() === graph ? geometry : null;
  const localScene = source?.getLocalScene();
  const effective = localScene?.isBasedOn(graph)
    ? effectiveSceneGraph(graph, localScene)
    : graph;
  const textProjection = source
    ? createInstanceTextLayoutProjection(
        source.getTextLayoutMetricsProvider(),
        MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
      )
    : undefined;
  const drawn = source
    ? resolvedInstanceGeometryGraph({
        pageId: source.state.getActivePageId(),
        graph: effective,
        components: source.state.getComponentIndex(),
        textProjection,
      })
    : null;
  const bounds = getUnionWorldBounds(drawn ?? effective, ids);
  if (
    !bounds ||
    textProjection?.deferredInstanceIds.size ||
    textProjection?.refusedKeys.size ||
    drawn?.rejectedInstanceId()
  )
    return false;
  focusBounds(bounds, ports);
  return true;
}
