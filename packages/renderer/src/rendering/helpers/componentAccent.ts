import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

export interface InteractionColorPalette {
  idle: number;
  active: number;
}

export interface NodeInteractionColors {
  ordinary: InteractionColorPalette;
  component: InteractionColorPalette;
}

function nodeHasComponentAccent(node: BaseNode): boolean {
  return (
    hasComponent(node, 'componentVariant') ||
    hasComponent(node, 'componentSet') ||
    hasComponent(node, 'instance')
  );
}

/** Components, instances, and everything nested inside either use purple. */
export function nodeUsesComponentAccent(
  graph: SceneGraphLike,
  node: BaseNode,
): boolean {
  return (
    nodeHasComponentAccent(node) ||
    graph.getAncestors(node.id).some(nodeHasComponentAccent)
  );
}

export function resolveNodeInteractionColor(
  graph: SceneGraphLike,
  node: BaseNode,
  active: boolean,
  colors: NodeInteractionColors,
): number {
  const palette = nodeUsesComponentAccent(graph, node)
    ? colors.component
    : colors.ordinary;
  return active ? palette.active : palette.idle;
}

/** True only when one non-empty selection scope is wholly component-family. */
export function scopeUsesComponentAccent(
  graph: SceneGraphLike,
  memberIds: Iterable<string>,
): boolean {
  let hasNode = false;
  for (const id of memberIds) {
    hasNode = true;
    const node = graph.getNode(id);
    if (!node || !nodeUsesComponentAccent(graph, node)) return false;
  }
  return hasNode;
}
