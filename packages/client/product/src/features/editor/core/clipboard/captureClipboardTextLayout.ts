import type { BaseNode } from '@repo/engine/nodes';
import {
  resolveInstanceTreeResult,
  type ResolveInstanceTreeInput,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { InternalClipboardItem } from '@repo/renderer';
import {
  createInstanceTextLayoutProjection,
  projectInstanceLayoutNode,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/geometry-projection';
import type { WorkspaceDoc } from '@repo/workspace';

type ProjectOccurrence = NonNullable<
  ResolveInstanceTreeInput['projectLayoutNode']
>;

/** Text metrics belong to the source canvas and its font IDs. Retain just the
 * resulting sizes for foreign paste, which can outlive that renderer. */
export function captureClipboardTextLayout(
  doc: WorkspaceDoc,
  pageId: string,
  graph: SceneGraphLike,
  items: readonly InternalClipboardItem[],
  sourceIds: ReadonlyMap<string, string>,
  definitions: readonly BaseNode[],
  provider: TextLayoutMetricsProvider | null,
): ProjectOccurrence | undefined {
  if (
    !provider ||
    !definitions.some(
      ({ components }) =>
        components.text && components.text.autoResize !== 'fixed',
    )
  )
    return;
  const projection = createInstanceTextLayoutProjection(provider);
  const sizes = new Map<
    string,
    Map<number, { width: number; height: number }>
  >();
  const capture = (instanceId: string, clipboardId: string) => {
    const occurrence = new Map<number, { width: number; height: number }>();
    resolveInstanceTreeResult({
      pageId,
      graph,
      components: doc.componentIndex,
      instanceId,
      projectLayoutNode(node, key, source) {
        const projected = projectInstanceLayoutNode(
          projection,
          instanceId,
          node,
          key,
          source,
        );
        if (projected !== node) {
          const { width, height } = projected.components.transform;
          occurrence.set(key, { width, height });
        }
        return projected;
      },
    });
    if (occurrence.size) sizes.set(clipboardId, occurrence);
  };
  for (const item of items) {
    if (item.kind === 'subtree') {
      for (const node of item.nodes) {
        const id = sourceIds.get(node.id);
        if (node.components.instance && id) capture(id, node.id);
      }
    } else {
      for (const node of graph.getDescendants(item.variantId))
        if (node.components.instance) capture(node.id, node.id);
    }
  }
  if (!sizes.size) return;
  return (node, key, _source, instanceId) => {
    const size = sizes.get(instanceId)?.get(key);
    if (!size) return node;
    return {
      ...node,
      components: {
        ...node.components,
        transform: { ...node.components.transform, ...size },
      },
    };
  };
}
