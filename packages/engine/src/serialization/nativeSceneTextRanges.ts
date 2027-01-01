import type { BaseNode } from '../nodes/types';
import type { InstancePropertyOverride } from '../scene/componentIdentity';
import type { SceneGraph } from '../scene/SceneGraph';
import type { ComponentIndexReader } from '../scene/ComponentIndexReader';
import { VariantLayerIndex } from '../scene/VariantLayerIndex';
import {
  createInstanceTextReferences,
  mapInstanceTextRange,
} from '../scene/mapInstanceTextRange';

const SNAPSHOT_PAGE = 'native-text-ranges';

/** The complete portable graph contains its component dependency closure. */
function snapshotComponents(graph: SceneGraph): ComponentIndexReader {
  const layers = new Map<string, VariantLayerIndex<BaseNode>>();
  const componentSet = (id: string) => {
    const node = graph.getNode(id);
    return node?.components.componentSet ? node : undefined;
  };
  const variant = (setId: string, id: string) => {
    const node = graph.getNode(id);
    return node?.components.componentVariant && node.parentId === setId
      ? node
      : undefined;
  };
  function variantLayers(componentSetId: string, variantId: string) {
    if (!variant(componentSetId, variantId)) return undefined;
    let index = layers.get(variantId);
    if (!index) {
      index = new VariantLayerIndex<BaseNode>();
      const stack: { node: BaseNode; path: string[] }[] = graph
        .getChildren(variantId)
        .map((node) => ({ node, path: [] }));
      while (stack.length > 0) {
        const current = stack.pop()!;
        const path = current.node.components.componentLayer
          ? [...current.path, current.node.components.componentLayer.id]
          : current.path;
        index.add(JSON.stringify(path), current.node);
        for (const node of graph.getChildren(current.node.id))
          stack.push({ node, path });
      }
      layers.set(variantId, index);
    }
    return index;
  }
  return {
    resolveComponentSet: ({ nodeId }) => {
      const node = componentSet(nodeId);
      return node
        ? { address: { pageId: SNAPSHOT_PAGE, nodeId }, node, scene: graph }
        : undefined;
    },
    getComponentSet: ({ nodeId }) => componentSet(nodeId),
    getVariant: ({ componentSetId, variantId }) =>
      variant(componentSetId, variantId),
    getVariantLayer: ({ componentSetId, variantId, layerPath }) =>
      variantLayers(componentSetId, variantId)?.get(JSON.stringify(layerPath)),
    alternateVariantLayers: ({ componentSetId, variantId }) => {
      const index = variantLayers(componentSetId, variantId);
      return index?.hasSharedPaths
        ? (path) => index.alternates(JSON.stringify(path))
        : undefined;
    },
    getInstances: () => [],
  };
}

/** Portable snapshots own a single identity space and their complete component source closure. */
export function createNativeSceneComponentContext(graph: SceneGraph) {
  return { pageId: SNAPSHOT_PAGE, components: snapshotComponents(graph) };
}

const hasTextRange = ({ property }: InstancePropertyOverride) =>
  'range' in property && property.range !== undefined;

export function nativeInstanceTextRangeMapper(graph: SceneGraph) {
  const context = { ...createNativeSceneComponentContext(graph), graph };
  return (
    node: BaseNode,
    capture: boolean,
  ): readonly InstancePropertyOverride[] | undefined => {
    const properties = node.components.instanceOverrides?.properties;
    if (!properties) return undefined;
    if (!properties.some(hasTextRange)) return properties;
    const referenceOf = createInstanceTextReferences(context, node.id);
    return properties.flatMap(
      (override) =>
        mapInstanceTextRange(
          context,
          node.id,
          override,
          capture ? 'anchor' : 'portable',
          override.layerPath,
          referenceOf,
        ) ?? [],
    );
  };
}

/** Rebind imported logical range addresses before any source text can be edited. */
export function reanchorNativeInstanceTextRanges(graph: SceneGraph): void {
  const map = nativeInstanceTextRangeMapper(graph);
  const nodes = [...graph.getAllNodes().values()].filter((node) =>
    node.components.instanceOverrides?.properties.some(hasTextRange),
  );
  if (nodes.length === 0) return;
  graph.batchUpdate(() => {
    for (const node of nodes) {
      const properties = map(node, true);
      if (properties)
        graph.updateComponent(node.id, 'instanceOverrides', { properties });
    }
  });
}
