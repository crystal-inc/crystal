import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  componentNodeAddressKey,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';

/**
 * Every OTHER page hosting a component set the frame's subtree renders,
 * transitively through sets that nest instances of further sets. An edit on
 * one of those pages changes what the frame draws, so the Focus twin listens
 * to them too. Excludes `pageId` itself.
 */
export function collectReferencedComponentPages(input: {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootId: string;
}): ReadonlySet<string> {
  const pages = new Set<string>();
  const visited = new Set<string>();
  const root = input.graph.getNode(input.rootId);
  if (!root) return pages;
  const queue: { node: BaseNode; pageId: string }[] = [
    root,
    ...input.graph.getDescendants(input.rootId),
  ].map((node) => ({ node, pageId: input.pageId }));
  for (let i = 0; i < queue.length; i++) {
    const { node, pageId } = queue[i]!;
    if (!hasComponent(node, 'instance')) continue;
    const resolved = input.components.resolveComponentSet({
      pageId,
      nodeId: node.components.instance.componentSetId,
    });
    if (!resolved) continue;
    const key = componentNodeAddressKey(resolved.address);
    if (visited.has(key)) continue;
    visited.add(key);
    if (resolved.address.pageId !== input.pageId)
      pages.add(resolved.address.pageId);
    for (const child of resolved.scene.getDescendants(resolved.address.nodeId))
      queue.push({ node: child, pageId: resolved.address.pageId });
  }
  return pages;
}
