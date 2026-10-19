import {
  canFillAutoLayoutAxis,
  childFillFixesParent,
  containerHugFixesFillChildren,
  getNodeAutoLayout,
  isCurrentFlexFlowChild,
  type FlexItemSizing,
} from '@repo/engine/layout';
import { componentFieldTarget } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import {
  resolveInstanceTree,
  sceneTargetKey,
  type ResolveSceneTargetInput,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { countedResolveSceneTarget } from './countedResolveSceneTarget';

type PhysicalAxis = 'horizontal' | 'vertical';

/** One sizing-mode choice on one physical axis: the item's own (Fixed / Hug /
 * Fill in its parent's flow) or the container's (Fixed / Hug its children). */
export type AutoLayoutSizingRequest = { readonly axis: PhysicalAxis } & (
  | { readonly kind: 'child-sizing'; readonly value: FlexItemSizing }
  | { readonly kind: 'container-sizing'; readonly value: 'fixed' | 'hug' }
);

export type AutoLayoutSizingRead = Omit<ResolveSceneTargetInput, 'target'>;

/** The children of `parent` as resolved scene targets — occurrence layers for
 * an instance, graph children otherwise. */
function resolvedChildren(
  read: AutoLayoutSizingRead,
  parent: ResolvedSceneTarget,
): ResolvedSceneTarget[] {
  const instanceId = parent.rootInstance?.id;
  if (instanceId) {
    const tree = resolveInstanceTree({ ...read, instanceId });
    return (
      tree?.layers.filter(
        (layer) =>
          layer.parentTarget &&
          sceneTargetKey(layer.parentTarget) === sceneTargetKey(parent.target),
      ) ?? []
    );
  }
  return read.graph.getChildIds(parent.node.id).flatMap((id) => {
    const child = countedResolveSceneTarget({
      ...read,
      target: { kind: 'node', nodeId: id },
    });
    return child ? [child] : [];
  });
}

/**
 * The complete set of semantic writes ONE sizing choice makes, including the
 * conflicts it resolves on its neighbours (engine `autoLayoutSizingPolicy`):
 * a child Fill that a Hug parent cannot honour fixes that parent's axis; a
 * container switching to Hug packs its main-axis distribution and fixes the
 * Fill children that would make the axis circular. Null when the choice is not
 * available on `resolved` (no auto-layout parent / no auto layout / a Fill the
 * flow cannot give).
 *
 * Shared by the sizing PREVIEW and the canvas double-click COMMIT, so what the
 * hover preview draws is exactly what the edit writes.
 */
export function autoLayoutSizingIntents(
  read: AutoLayoutSizingRead,
  resolved: ResolvedSceneTarget,
  request: AutoLayoutSizingRequest,
): LayoutEditIntent[] | null {
  const { axis } = request;
  const node = resolved.node;
  const sizeChild = (target: SceneTarget, value: FlexItemSizing) =>
    createSetPropertyIntent(
      target,
      componentFieldTarget('layoutChild', ['sizing', axis] as const),
      value,
    );
  const sizeContainer = (target: SceneTarget, value: 'fixed' | 'hug') =>
    createSetPropertyIntent(
      target,
      componentFieldTarget('children', ['flexLayout', 'sizing', axis] as const),
      value,
    );
  const intents: LayoutEditIntent[] = [];
  if (request.kind === 'child-sizing') {
    const parent = resolved.parentTarget
      ? countedResolveSceneTarget({ ...read, target: resolved.parentTarget })
      : undefined;
    const layout = parent ? getNodeAutoLayout(parent.node) : null;
    if (
      !parent ||
      !layout ||
      (request.value === 'fill' && !canFillAutoLayoutAxis(node, layout, axis))
    )
      return null;
    intents.push(sizeChild(resolved.target, request.value));
    if (
      childFillFixesParent(
        node,
        layout,
        resolvedChildren(read, parent)
          .map((child) => child.node)
          .filter(isCurrentFlexFlowChild),
        axis,
        request.value,
      )
    )
      intents.push(sizeContainer(parent.target, 'fixed'));
    return intents;
  }
  const layout = getNodeAutoLayout(node);
  if (!layout) return null;
  intents.push(sizeContainer(resolved.target, request.value));
  if (request.value !== 'hug') return intents;
  if (layout.direction === axis)
    intents.push(
      createSetPropertyIntent(
        resolved.target,
        componentFieldTarget('children', [
          'flexLayout',
          'distribution',
          'mode',
        ] as const),
        'packed',
      ),
    );
  const flowChildren = resolvedChildren(read, resolved).filter((child) =>
    isCurrentFlexFlowChild(child.node),
  );
  if (
    containerHugFixesFillChildren(
      layout,
      flowChildren.map((child) => child.node),
      axis,
    )
  ) {
    for (const child of flowChildren)
      if (child.node.components.layoutChild?.sizing[axis] === 'fill')
        intents.push(sizeChild(child.target, 'fixed'));
  }
  return intents;
}
