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
  return hasComponent(node, 'component') || hasComponent(node, 'instance');
}

export function nodeUsesComponentAccent(graph: SceneGraphLike, node: BaseNode): boolean {
  return nodeHasComponentAccent(node) || graph.getAncestors(node.id).some(nodeHasComponentAccent);
}

export function resolveNodeInteractionColor(
  graph: SceneGraphLike,
  node: BaseNode,
  active: boolean,
  colors: NodeInteractionColors,
): number {
  const palette = nodeUsesComponentAccent(graph, node) ? colors.component : colors.ordinary;
  return active ? palette.active : palette.idle;
}

export function selectionUsesComponentAccent(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): boolean {
  if (selectedIds.size === 0) return false;
  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (!node || !nodeUsesComponentAccent(graph, node)) return false;
  }
  return true;
}
