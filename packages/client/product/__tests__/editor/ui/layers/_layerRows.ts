import type { ComponentIndexReader, SceneTargetKey } from '@repo/engine/scene';
import {
  LayerTreeProjector,
  type LayerTreeGraph,
  type LayerTreeItem,
} from '@/features/editor/ui/layers/layerTreeProjection';

/** The oracle: one complete projection from a fresh projector, no retained state. */
export function buildLayerTreeProjection(input: {
  readonly pageId: string;
  readonly graph: LayerTreeGraph;
  readonly components: ComponentIndexReader;
  readonly rootIds: readonly string[];
  readonly collapsedKeys: ReadonlySet<SceneTargetKey>;
}): LayerTreeItem[] {
  const projector = new LayerTreeProjector(
    input.pageId,
    input.graph,
    input.components,
  );
  try {
    return projector.project(input.rootIds, input.collapsedKeys);
  } finally {
    projector.dispose();
  }
}

/** What a row shows; node identity is excluded because position-only batches
 *  deliberately keep the previous node object. */
export function rowShape(rows: readonly LayerTreeItem[]) {
  return rows.map((row) => ({
    key: row.key,
    depth: row.depth,
    hasChildren: row.hasChildren,
    draggable: row.draggable,
    name: row.node.name,
    type: row.node.type,
  }));
}
