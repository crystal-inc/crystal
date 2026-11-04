import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type { RasterExportGeometry } from '@repo/engine/export';

/** Slice PNGs use crop-local axes; their placement belongs to the prepared scene. */
export function resolveDetachedRasterPlacement(
  graph: SceneGraph,
  rootId: string,
  geometry: RasterExportGeometry,
  scale: number,
): RasterExportGeometry {
  if (graph.getNode(rootId)?.type !== 'slice') return geometry;
  const anchor = getNodeRotatedVisualBounds(graph, rootId);
  return {
    ...geometry,
    deviceLeft: Math.floor(anchor.x * scale),
    deviceTop: Math.floor(anchor.y * scale),
  };
}
