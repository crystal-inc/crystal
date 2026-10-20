import type { BaseNode } from '../nodes/types';
import type { InstancePropertyOverride } from '../scene/componentIdentity';
import {
  captureTextColorRange,
  resolveTextColorRange,
  type TextColorRange,
} from '../nodes/text/textColorRange';
import type { SceneGraph } from '../scene/SceneGraph';
import type { ComponentIndexReader } from '../scene/ComponentIndexReader';
import { resolveInstanceLayer } from '../scene/resolvedInstanceTree';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
} from '../scene/resolveSceneTarget';

const SNAPSHOT_PAGE = 'native-text-ranges';

/** The complete portable graph contains its component dependency closure. */
function snapshotComponents(graph: SceneGraph): ComponentIndexReader {
  const layers = new Map<string, Map<string, BaseNode>>();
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
    getVariantLayer: ({ componentSetId, variantId, layerPath }) => {
      if (!variant(componentSetId, variantId)) return undefined;
      let index = layers.get(variantId);
      if (!index) {
        index = new Map();
        const stack: { node: BaseNode; path: string[] }[] = graph
          .getChildren(variantId)
          .map((node) => ({ node, path: [] }));
        while (stack.length > 0) {
          const current = stack.pop()!;
          const path = current.node.components.componentLayer
            ? [...current.path, current.node.components.componentLayer.id]
            : current.path;
          index.set(JSON.stringify(path), current.node);
          for (const node of graph.getChildren(current.node.id))
            stack.push({ node, path });
        }
        layers.set(variantId, index);
      }
      return index.get(JSON.stringify(layerPath));
    },
    getInstances: () => [],
  };
}

export function nativeInstanceTextRangeMapper(graph: SceneGraph) {
  const components = snapshotComponents(graph);
  return (
    node: BaseNode,
    capture: boolean,
  ): readonly InstancePropertyOverride[] | undefined => {
    const properties = node.components.instanceOverrides?.properties;
    if (!properties) return undefined;
    return properties.map((override) => {
      const property = override.property;
      if (
        property.kind !== 'text-field' ||
        (property.field !== 'color' && property.field !== 'colorOpacity') ||
        !property.range
      )
        return override;
      const resolved =
        override.layerPath.length > 0
          ? resolveInstanceLayer({
              pageId: SNAPSHOT_PAGE,
              graph,
              components,
              instanceId: node.id,
              layerPath: override.layerPath,
            })
          : resolveSceneTarget({
              pageId: SNAPSHOT_PAGE,
              graph,
              components,
              target: { kind: 'node', nodeId: node.id },
            });
      const reference = resolved && textRangeReferenceForTarget(resolved);
      if (!reference) {
        // A portable snapshot keeps only the numeric endpoints.
        return capture
          ? override
          : ({
              ...override,
              property: {
                ...property,
                range: { from: property.range.from, to: property.range.to },
              },
            } as InstancePropertyOverride);
      }
      const absolute = resolveTextColorRange(reference, property.range);
      const range: TextColorRange = capture
        ? captureTextColorRange(reference, absolute)
        : absolute;
      // Only endpoints change; the discriminated property/value pair is preserved.
      return {
        ...override,
        property: { ...property, range },
      } as InstancePropertyOverride;
    });
  };
}

/** Rebind imported logical range addresses before any source text can be edited. */
export function reanchorNativeInstanceTextRanges(graph: SceneGraph): void {
  const map = nativeInstanceTextRangeMapper(graph);
  const nodes = [...graph.getAllNodes().values()].filter((node) =>
    node.components.instanceOverrides?.properties.some(
      (entry) =>
        entry.property.kind === 'text-field' &&
        (entry.property.field === 'color' ||
          entry.property.field === 'colorOpacity') &&
        entry.property.range,
    ),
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
