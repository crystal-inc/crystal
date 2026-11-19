import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  InstanceLayerKeyPath,
  resolveInstanceTreeResult,
  sceneTargetKey,
  type ComponentIndexReader,
  type ResolvedInstanceLayerTarget,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';

export interface LayerTreeItem {
  readonly target: SceneTarget;
  readonly key: SceneTargetKey;
  readonly node: BaseNode;
  readonly depth: number;
  readonly hasChildren: boolean;
  readonly draggable: boolean;
}

interface PendingItem {
  readonly target: SceneTarget;
  readonly node: BaseNode;
  readonly depth: number;
  readonly logical?: {
    readonly groups: LogicalChildren;
    readonly occurrenceKey: number;
    readonly path: InstanceLayerKeyPath;
  };
}

export interface BuildLayerTreeProjectionInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootIds: readonly string[];
  readonly collapsedKeys: ReadonlySet<SceneTargetKey>;
}

type LogicalChildren = ReadonlyMap<
  number,
  readonly ResolvedInstanceLayerTarget[]
>;

function groupLogicalChildren(
  layers: readonly ResolvedInstanceLayerTarget[],
): LogicalChildren {
  const groups = new Map<number, ResolvedInstanceLayerTarget[]>();
  for (const layer of layers) {
    const parentKey = layer.occurrenceParentKey;
    const children = groups.get(parentKey);
    if (children) children.push(layer);
    else groups.set(parentKey, [layer]);
  }
  return groups;
}

function physicalChildren(
  graph: SceneGraphLike,
  node: BaseNode,
  depth: number,
): PendingItem[] {
  if (!hasComponent(node, 'children')) return [];
  const children: PendingItem[] = [];
  for (const childId of graph.getChildIds(node.id)) {
    const child = graph.getNode(childId);
    if (child) {
      children.push({
        target: nodeSceneTarget(child.id),
        node: child,
        depth,
      });
    }
  }
  return children;
}

function logicalChildren(
  parent: NonNullable<PendingItem['logical']>,
  depth: number,
): PendingItem[] {
  return (parent.groups.get(parent.occurrenceKey) ?? []).map((layer) => ({
    target: layer.target,
    node: layer.node,
    depth,
    logical: {
      groups: parent.groups,
      occurrenceKey: layer.occurrenceKey,
      // The engine emits an occurrence only for a source with a logical layer id.
      path: parent.path.child(layer.sourceNode.components.componentLayer!.id),
    },
  }));
}

/**
 * Project the authored graph and on-demand instance trees into one Layers list.
 * Logical instance rows retain exact SceneTarget identity and never enter the
 * physical graph or drag model.
 */
export function buildLayerTreeProjection({
  pageId,
  graph,
  components,
  rootIds,
  collapsedKeys,
}: BuildLayerTreeProjectionInput): LayerTreeItem[] {
  const result: LayerTreeItem[] = [];
  const stack: PendingItem[] = [];
  // Hashing every complete key in a deep chain would reread each prefix.
  // Most row keys cannot match a collapsed key even by string length.
  let collapsedLengths: Set<number> | undefined;

  for (const rootId of rootIds) {
    const root = graph.getNode(rootId);
    if (root) {
      stack.push({
        target: nodeSceneTarget(root.id),
        node: root,
        depth: 0,
      });
    }
  }

  while (stack.length > 0) {
    const current = stack.pop()!;
    const key = current.logical?.path.key ?? sceneTargetKey(current.target);
    if (current.logical && !collapsedLengths)
      collapsedLengths = new Set(
        Array.from(collapsedKeys, (key) => key.length),
      );
    const collapsed =
      (!current.logical || collapsedLengths!.has(key.length)) &&
      collapsedKeys.has(key);
    let projectedNode = current.node;
    let children: PendingItem[];
    let hasChildren: boolean | undefined;

    if (current.logical) {
      hasChildren = current.logical.groups.has(current.logical.occurrenceKey);
      children = collapsed
        ? []
        : logicalChildren(current.logical, current.depth + 1);
    } else if (hasComponent(current.node, 'instance')) {
      const resolution = resolveInstanceTreeResult({
        pageId,
        graph,
        components,
        instanceId: current.node.id,
      });
      const tree =
        resolution.status === 'resolved' ? resolution.tree : undefined;
      projectedNode = tree?.root.node ?? current.node;
      hasChildren = !!tree?.layers.length;
      children =
        collapsed || !tree
          ? []
          : logicalChildren(
              {
                groups: groupLogicalChildren(tree.layers),
                occurrenceKey: 0,
                path: InstanceLayerKeyPath.root(current.node.id),
              },
              current.depth + 1,
            );
    } else {
      children = physicalChildren(graph, current.node, current.depth + 1);
    }

    result.push({
      target: current.target,
      key,
      node: projectedNode,
      depth: current.depth,
      hasChildren: hasChildren ?? children.length > 0,
      draggable: current.target.kind === 'node',
    });

    if (!collapsed) {
      for (const child of children) stack.push(child);
    }
  }

  return result;
}
