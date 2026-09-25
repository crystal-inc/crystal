import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getNodeAutoLayout } from './access';
import type { FlexDirection, FlexItemLayout } from './types';

/** Transform fields whose value is currently determined by a parent's layout. */
export type ParentOwnedTransformField = 'width' | 'height';

const physicalFieldsByMode: Record<
  FlexDirection,
  Readonly<{
    primary: ParentOwnedTransformField;
    cross: ParentOwnedTransformField;
  }>
> = {
  horizontal: { primary: 'width', cross: 'height' },
  vertical: { primary: 'height', cross: 'width' },
};

/** Physical transform fields corresponding to a layout's primary/cross axes. */
export function autoLayoutPhysicalFields(mode: FlexDirection): Readonly<{
  primary: ParentOwnedTransformField;
  cross: ParentOwnedTransformField;
}> {
  return physicalFieldsByMode[mode];
}

/** Clamp an authored physical child size, with a hard minimum winning conflicts. */
export function clampLayoutChildSize(
  layoutChild: FlexItemLayout | undefined,
  field: ParentOwnedTransformField,
  value: number,
): number {
  if (!layoutChild) return value;
  const bounds =
    field === 'width'
      ? layoutChild.bounds.horizontal
      : layoutChild.bounds.vertical;
  const { min, max } = bounds;
  return Math.max(min ?? -Infinity, Math.min(max ?? Infinity, value));
}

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

  const owned = new Set<ParentOwnedTransformField>();
  if (layoutChild.sizing.horizontal === 'fill') owned.add('width');
  if (layoutChild.sizing.vertical === 'fill') owned.add('height');
  return owned;
}
