import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  componentNodeAddressKey,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';

/** What a frame's rendering depends on beyond its own subtree. */
export interface ReferencedComponentSources {
  /** Every OTHER page hosting a set the frame renders. Excludes `pageId`. */
  readonly pages: ReadonlySet<string>;
  /** Root ids of the sets the frame renders that live on `pageId` itself. */
  readonly localSetIds: ReadonlySet<string>;
}

/**
 * The component sets the frame's subtree renders, transitively through sets
 * that nest instances of further sets. An edit to one of them changes what the
 * frame draws, so the Focus twin listens to them too: another page as a whole,
 * a set on the frame's own page by its root.
 */
export function collectReferencedComponentPages(input: {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootId: string;
}): ReferencedComponentSources {
  const pages = new Set<string>();
  const localSetIds = new Set<string>();
  const visited = new Set<string>();
  const root = input.graph.getNode(input.rootId);
  if (!root) return { pages, localSetIds };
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
    else localSetIds.add(resolved.address.nodeId);
    for (const child of resolved.scene.getDescendants(resolved.address.nodeId))
      queue.push({ node: child, pageId: resolved.address.pageId });
  }
  return { pages, localSetIds };
}
