import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  childFillFixesParent,
  clampLayoutChildSize,
  manualResizeSizing,
  type FlexItemLayout,
  type FlexItemSizing,
  type FlexLayout,
  type PhysicalSizing,
} from '@repo/engine/layout';
import {
  componentFieldTarget,
  normalizeTransformForWrite,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { resizeNodeGeometry } from '@repo/engine/geometry';
import {
  createSetPropertyIntent,
  createSetStructureIntent,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import { propertyTargetToBindingTarget } from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import { AUTO_LAYOUT_PROPERTY_TARGETS } from './autoLayoutPropertyTargets';

const SIZE_PROPERTIES = {
  width: componentFieldTarget('transform', ['width']),
  height: componentFieldTarget('transform', ['height']),
} as const;

function requiredBindingTarget(
  property: Parameters<typeof propertyTargetToBindingTarget>[0],
) {
  const binding = propertyTargetToBindingTarget(property);
  if (
    binding?.kind === 'transform' &&
    (binding.field === 'minWidth' ||
      binding.field === 'maxWidth' ||
      binding.field === 'minHeight' ||
      binding.field === 'maxHeight')
  ) {
    return { kind: 'transform', field: binding.field } as const;
  }
  throw new Error('Layout bound must have a canonical binding');
}

const SIZE_BOUND_BINDINGS = {
  horizontal: {
    min: requiredBindingTarget(
      AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.boundLeaf.horizontal.min,
    ),
    max: requiredBindingTarget(
      AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.boundLeaf.horizontal.max,
    ),
  },
  vertical: {
    min: requiredBindingTarget(
      AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.boundLeaf.vertical.min,
    ),
    max: requiredBindingTarget(
      AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.boundLeaf.vertical.max,
    ),
  },
} as const;

function currentItem(node: BaseNode): FlexItemLayout {
  return node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT;
}

export function createLayoutChildSizingIntent(
  target: SceneTarget,
  _node: BaseNode,
  axis: keyof PhysicalSizing<unknown>,
  value: FlexItemSizing,
): LayoutEditIntent {
  return createSetPropertyIntent(
    target,
    AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.sizingLeaf[axis],
    value,
  );
}

/** Last-authored child Fill wins over a conflicting parent Hug axis. */
export function createLayoutChildSizingEditIntents({
  target,
  node,
  axis,
  value,
  parent,
  parentLayout,
  flowChildren,
}: {
  target: SceneTarget;
  node: BaseNode;
  axis: 'horizontal' | 'vertical';
  value: FlexItemSizing;
  parent: BaseNode | null;
  parentLayout: FlexLayout | null;
  flowChildren: readonly BaseNode[];
}): LayoutEditIntent[] {
  const intents = [createLayoutChildSizingIntent(target, node, axis, value)];
  if (value !== 'fill' || !parent || !parentLayout) return intents;

  if (!childFillFixesParent(node, parentLayout, flowChildren, axis, value))
    return intents;

  intents.push(
    createSetPropertyIntent(
      { kind: 'node', nodeId: parent.id },
      AUTO_LAYOUT_PROPERTY_TARGETS.flexLayoutLeaf.sizing[axis],
      'fixed',
    ),
  );
  return intents;
}

/** Last-authored bound wins by reconciling the opposite bound atomically. */
export function createLayoutChildBoundEditIntents(
  target: SceneTarget,
  node: BaseNode,
  axis: 'horizontal' | 'vertical',
  bound: 'min' | 'max',
  value: number | undefined,
): LayoutEditIntent[] {
  const item = currentItem(node);
  const opposite = bound === 'min' ? 'max' : 'min';
  const currentAxis = item.bounds[axis];
  const crosses =
    value !== undefined &&
    currentAxis[opposite] !== undefined &&
    (bound === 'min'
      ? value > currentAxis[opposite]!
      : value < currentAxis[opposite]!);
  const intents: LayoutEditIntent[] = [
    createSetPropertyIntent(
      target,
      AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.boundLeaf[axis][bound],
      value,
    ),
    {
      kind: 'clear-binding',
      target,
      binding: SIZE_BOUND_BINDINGS[axis][bound],
    },
  ];
  if (crosses) {
    intents.push(
      createSetPropertyIntent(
        target,
        AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.boundLeaf[axis][opposite],
        value,
      ),
      {
        kind: 'clear-binding',
        target,
        binding: SIZE_BOUND_BINDINGS[axis][opposite],
      },
    );
  }
  return intents;
}

/** A direct size write takes ownership of a matching Fill child axis. */
export function createAutoLayoutResizeEditIntents(
  target: SceneTarget,
  node: BaseNode,
  parentLayout: FlexLayout | null,
  size: Partial<Pick<TransformComponent, 'width' | 'height'>>,
): LayoutEditIntent[] {
  const nextSize: Partial<Pick<TransformComponent, 'width' | 'height'>> = {};
  for (const field of ['width', 'height'] as const) {
    const value = size[field];
    if (value !== undefined) {
      nextSize[field] = clampLayoutChildSize(
        node.components.layoutChild,
        field,
        value,
      );
    }
  }
  const normalized = normalizeTransformForWrite(node.type, nextSize);
  const intents: LayoutEditIntent[] = [];
  for (const field of ['width', 'height'] as const) {
    const value = normalized[field];
    if (value === undefined) continue;
    intents.push(
      createSetPropertyIntent(target, SIZE_PROPERTIES[field], value),
    );
    const axis = field === 'width' ? 'horizontal' : 'vertical';
    const sizing = manualResizeSizing(node, parentLayout, axis);
    if (sizing.container) {
      intents.push(
        createSetPropertyIntent(
          target,
          AUTO_LAYOUT_PROPERTY_TARGETS.flexLayoutLeaf.sizing[axis],
          sizing.container,
        ),
      );
    }
    if (sizing.item) {
      intents.push(
        createLayoutChildSizingIntent(target, node, axis, sizing.item),
      );
    }
  }
  // Plan both axes together: two separate full-path writes would overwrite
  // each other when the panel's aspect-ratio lock changes W and H at once.
  const geometry = resizeNodeGeometry(node, normalized);
  if (geometry?.points) {
    intents.push(
      createSetStructureIntent(
        target,
        componentFieldTarget('points', ['points']),
        geometry.points.points,
      ),
    );
  }
  if (geometry?.path) {
    intents.push(
      createSetStructureIntent(
        target,
        componentFieldTarget('path', ['subPaths']),
        geometry.path.subPaths,
      ),
    );
  }
  return intents;
}
