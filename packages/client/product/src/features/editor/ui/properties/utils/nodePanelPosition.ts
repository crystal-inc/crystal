import { getNodePositionBoundsInParent } from '@repo/engine/geometry';
import {
  getGeometryConfig,
  hasComponent,
  type BaseNode,
} from '@repo/engine/nodes';

/**
 * Resolve the local X/Y values authored by the properties panel.
 * Polylines use their visible endpoint bounds; box-like nodes use their raw
 * transform origin even when rotation changes their axis-aligned bounds.
 */
export function getNodePanelPosition(node: BaseNode): {
  x: number;
  y: number;
} {
  if (
    getGeometryConfig(node).primitive === 'polyline' &&
    hasComponent(node, 'points')
  ) {
    const bounds = getNodePositionBoundsInParent(node);
    return { x: bounds.x, y: bounds.y };
  }
  const { x, y } = node.components.transform;
  return { x, y };
}
