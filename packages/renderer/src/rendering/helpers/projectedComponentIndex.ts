import type { ComponentIndexReader, SceneGraphLike } from '@repo/engine/scene';

/** Read active-page component sources through the same view as their occurrences.
 * The canonical index still owns addresses, membership and cross-page lookup. */
export function projectedComponentIndex(
  pageId: string,
  graph: SceneGraphLike,
  components: ComponentIndexReader,
): ComponentIndexReader {
  const projectedNode = (
    sourcePageId: string,
    node: ReturnType<ComponentIndexReader['getComponentSet']>,
  ) =>
    sourcePageId === pageId && node !== undefined
      ? graph.getNode(node.id)
      : node;
  return {
    resolveComponentSet(reference) {
      const source = components.resolveComponentSet(reference);
      if (source === undefined || source.address.pageId !== pageId)
        return source;
      const node = graph.getNode(source.address.nodeId) ?? source.node;
      return { ...source, node, scene: graph };
    },
    getComponentSet: (address) =>
      projectedNode(address.pageId, components.getComponentSet(address)),
    getVariant: (address) =>
      projectedNode(address.pageId, components.getVariant(address)),
    getVariantLayer: (address) =>
      projectedNode(address.pageId, components.getVariantLayer(address)),
    alternateVariantLayers: (address) => {
      const read = components.alternateVariantLayers?.(address);
      if (!read) return;
      return function* (path) {
        for (const source of read(path)) {
          const node = projectedNode(address.pageId, source);
          if (node) yield node;
        }
      };
    },
    getInstances: (address) => components.getInstances(address),
  };
}
