import { getNodeVisualBounds } from '../geometry/bounds';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getExportConfig } from '../nodes/typeConfig';

export interface NodeSubtreeExportTarget {
  readonly kind: 'node-subtree';
  readonly nodeId: string;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
}

/**
 * A Slice owns this transformed document-space crop region. It deliberately
 * carries no content-selection flag: exporters compose the scene first and
 * crop to the node's transformed local `width × height` box last.
 */
export interface SliceRegionExportTarget {
  readonly kind: 'slice-region';
  readonly nodeId: string;
  readonly width: number;
  readonly height: number;
}

export type ResolvedExportTarget =
  | NodeSubtreeExportTarget
  | SliceRegionExportTarget;

/** Resolve the shared framing contract used by raster and vector exporters. */
export function resolveExportTarget(
  graph: SceneGraphLike,
  nodeId: string,
  contentsOnly: boolean,
): ResolvedExportTarget | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;

  if (getExportConfig(node).framing === 'document-region') {
    const { width, height } = node.components.transform;
    return {
      kind: 'slice-region',
      nodeId,
      width,
      height,
    };
  }

  const bounds = getNodeVisualBounds(graph, nodeId);
  return {
    kind: 'node-subtree',
    nodeId,
    width: bounds.width,
    height: bounds.height,
    contentsOnly,
  };
}
