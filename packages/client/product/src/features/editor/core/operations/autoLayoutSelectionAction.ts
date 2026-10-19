import {
  createNode,
  canAcceptChildInGraph,
  getAutoLayoutConfig,
  hasComponent,
  resolvePropertyAvailability,
  resolveTargetEditDecision,
  type EditTargetContext,
  type PropertyAvailability,
} from '@repo/engine/nodes';
import { filterToTopLevel, type SceneGraphLike } from '@repo/engine/scene';
import { AUTO_LAYOUT_PROPERTY_TARGETS } from './autoLayoutPropertyTargets';

/** Skip expected protected targets; unexpected operation failures still roll back. */
export function eligibleAutoLayoutNodeIds(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
  wrapExisting = false,
): string[] {
  const wrapper = createNode('frame');
  return filterToTopLevel(graph, nodeIds).filter((id) => {
    const node = graph.getNode(id);
    if (
      !node ||
      !resolveTargetEditDecision({ node }).enabled ||
      graph
        .getAncestors(id)
        .some((ancestor) => hasComponent(ancestor, 'instance'))
    )
      return false;
    if (
      !hasComponent(node, 'instance') &&
      getAutoLayoutConfig(node).hosts &&
      (!wrapExisting || !node.components.children?.flexLayout)
    )
      return true;
    return canAcceptChildInGraph(graph, wrapper, node);
  });
}

/** One shared add/remove intent for the canvas menu and keyboard commands. */
export function autoLayoutSelectionAction(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): 'add' | 'remove' | null {
  const ids = eligibleAutoLayoutNodeIds(graph, nodeIds);
  if (ids.length === 0) return null;
  return ids.every((id) => {
    const node = graph.getNode(id)!;
    return (
      !hasComponent(node, 'instance') &&
      node.components.children?.flexLayout != null
    );
  })
    ? 'remove'
    : 'add';
}

/** Adding layout wraps a bare instance; it does not edit source-owned children.
 * Retain the common lock/read-only/virtual-target decisions for every target. */
export function autoLayoutCreationAvailability(
  targets: readonly EditTargetContext[],
): PropertyAvailability {
  const states = targets.map((context) => {
    const availability = resolvePropertyAvailability({
      property: AUTO_LAYOUT_PROPERTY_TARGETS.flexLayout,
      targets: [context],
    });
    const decision = availability.decision;
    return context.target.kind === 'node' &&
      hasComponent(context.node, 'instance') &&
      !decision.enabled &&
      decision.reason === 'restricted-by-instance'
      ? { ...availability, decision: { enabled: true } as const }
      : availability;
  });
  const blocked = states.find(({ decision }) => !decision.enabled);
  return {
    supported: states.length > 0 && states.every(({ supported }) => supported),
    decision:
      blocked?.decision ??
      (states.length > 0
        ? { enabled: true }
        : { enabled: false, reason: 'unsupported' }),
  };
}
