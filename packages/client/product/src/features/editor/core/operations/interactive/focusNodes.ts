import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '../../engine/canvasStateBinding';
import {
  getUnionWorldBounds,
  type Bounds,
  type ViewportState,
} from '@repo/engine/geometry';
import {
  getFramingBounds,
  type LocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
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

type BoundsMeasure = (
  graph: SceneGraphLike,
  ids: readonly string[],
) => Bounds | null;

/**
 * The caller supplies its view geometry to include drawn layout, previews and measured instances.
 * Canonical geometry is used when that view has no matching renderer projection.
 *
 * Animate the canvas viewport to fit the layers `ids` name, each in full
 * (`getFramingBounds`), at ~80% of the canvas. `measure` replaces that rule for
 * a caller asking another question of the same drawn graph ("fit everything"
 * frames what the page paints). Mirror of `createPresetFrameFromViewport`'s session-state
 * pattern: read viewport-side state, delegate to engine primitives, write
 * back via the viewport store's `animateTo`.
 * If descendant projection cannot complete, the requested layers' world bounds
 * can still frame the camera when their own projection succeeds.
 *
 * This function's own job is the RESOLUTION: ids to a world rectangle; the framing itself belongs
 * to `focusBounds`, which callers holding a rectangle already (a projected overlay, a measured
 * region) reach for directly.
 *
 * Answers the viewport the camera animates to, or `null` when it did not move
 * it. No-ops when:
 *   - `ids` is empty,
 *   - no node in `ids` resolves to a non-degenerate bounds,
 *   - canvas size is not yet measured (zero width or height).
 */
export function focusNodes(
  ids: readonly string[],
  ports: CanvasViewStatePorts = mainCanvasViewState,
  geometry?: FocusNodesGeometrySource | null,
  measure: BoundsMeasure = getFramingBounds,
): ViewportState | null {
  if (ids.length === 0) return null;
  const graph = ports.scene.getState().graph;
  if (!graph) return null;
  const source = geometry?.state.getGraph() === graph ? geometry : null;
  const localScene = source?.getLocalScene();
  const effective = localScene?.isBasedOn(graph)
    ? effectiveSceneGraph(graph, localScene)
    : graph;
  let bounds = source
    ? measureDrawnBounds(effective, ids, source, measure)
    : measure(effective, ids);
  if (bounds === undefined && source) {
    // Give the requested layers their own admission budget. Measuring paint
    // reach may have visited a descendant whose layout cannot be resolved.
    bounds = measureDrawnBounds(effective, ids, source, getUnionWorldBounds);
  }
  return bounds ? focusBounds(bounds, ports) : null;
}

/** A refused/incomplete projection is undefined. A measured empty region is null. */
function measureDrawnBounds(
  graph: SceneGraphLike,
  ids: readonly string[],
  source: FocusNodesGeometrySource,
  measure: BoundsMeasure,
): Bounds | null | undefined {
  const textProjection = createInstanceTextLayoutProjection(
    source.getTextLayoutMetricsProvider(),
    MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  );
  const drawn = resolvedInstanceGeometryGraph({
    pageId: source.state.getActivePageId(),
    graph,
    components: source.state.getComponentIndex(),
    textProjection,
  });
  const bounds = measure(drawn, ids);
  if (
    textProjection?.deferredInstanceIds.size ||
    textProjection?.refusedKeys.size ||
    drawn.rejectedInstanceId()
  )
    return undefined;
  return bounds;
}
