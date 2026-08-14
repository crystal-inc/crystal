import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getNodeAutoLayout } from './access';
import type { LayoutMode } from './types';

/** Transform fields whose value is currently determined by a parent's layout. */
export type ParentOwnedTransformField = 'width' | 'height';

const physicalFieldsByMode: Record<
  LayoutMode,
  Readonly<{ primary: ParentOwnedTransformField; cross: ParentOwnedTransformField }>
> = {
  horizontal: { primary: 'width', cross: 'height' },
  vertical: { primary: 'height', cross: 'width' },
};

/**
 * Returns the child transform fields that today's parent auto-layout policy
 * owns. Fill sizing is restricted to physical size axes; position ownership is
 * deliberately outside this accessor's current contract.
 */
export function parentOwnedTransformFields(
  graph: SceneGraphLike,
  nodeId: string,
): ReadonlySet<ParentOwnedTransformField> {
  const node = graph.getNode(nodeId);
  const parent = node ? graph.getParent(nodeId) : null;
  const layout = parent ? getNodeAutoLayout(parent) : null;
  const layoutChild = node?.components.layoutChild;
  if (!layout || !layoutChild) return new Set();

  const fields = physicalFieldsByMode[layout.mode];
  const owned = new Set<ParentOwnedTransformField>();
  if (layoutChild.sizingAlongPrimary === 'fill') owned.add(fields.primary);
  if (layoutChild.sizingAlongCross === 'fill') owned.add(fields.cross);
  return owned;
}
