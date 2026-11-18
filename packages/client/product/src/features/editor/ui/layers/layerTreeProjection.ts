import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  resolveEffectiveInstanceRoot,
  resolveInstanceTree,
  sceneTargetKey,
  type ComponentIndexReader,
  type ResolvedSceneTarget,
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
  readonly logicalChildren?: ReadonlyMap<
    SceneTargetKey,
    readonly ResolvedSceneTarget[]
  >;
}

export interface BuildLayerTreeProjectionInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootIds: readonly string[];
  readonly collapsedKeys: ReadonlySet<SceneTargetKey>;
  readonly branchFilter?: LayerTreeBranchFilter;
}

export interface LayerTreeBranchFilter {
  readonly hiddenBranches: ReadonlySet<string>;
  readonly supportingSections: ReadonlySet<string>;
}

function groupLogicalChildren(
  layers: readonly ResolvedSceneTarget[],
): ReadonlyMap<SceneTargetKey, readonly ResolvedSceneTarget[]> {
  const groups = new Map<SceneTargetKey, ResolvedSceneTarget[]>();
  for (const layer of layers) {
    if (layer.parentTarget === null) continue;
    const parentKey = sceneTargetKey(layer.parentTarget);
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
  hiddenBranches?: ReadonlySet<string>,
): PendingItem[] {
  if (!hasComponent(node, 'children')) return [];
  const children: PendingItem[] = [];
  for (const childId of graph.getChildIds(node.id)) {
    if (hiddenBranches?.has(childId)) continue;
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

function logicalChildren(parent: PendingItem): PendingItem[] {
  if (!parent.logicalChildren) return [];
  return (parent.logicalChildren.get(sceneTargetKey(parent.target)) ?? []).map(
    (child) => ({
      target: child.target,
      node: child.node,
      depth: parent.depth + 1,
      logicalChildren: parent.logicalChildren,
    }),
  );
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
  branchFilter,
}: BuildLayerTreeProjectionInput): LayerTreeItem[] {
  const result: LayerTreeItem[] = [];
  const stack: PendingItem[] = [];

  for (const rootId of rootIds) {
    if (branchFilter?.hiddenBranches.has(rootId)) continue;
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
    if (
      current.target.kind === 'node' &&
      branchFilter?.supportingSections.has(current.node.id)
    ) {
      for (const child of physicalChildren(
        graph,
        current.node,
        current.depth,
        branchFilter.hiddenBranches,
      )) {
        stack.push(child);
      }
      continue;
    }
    const key = sceneTargetKey(current.target);
    let projectedNode = current.node;
    let children: PendingItem[];

    if (current.target.kind === 'instance-layer') {
      children = logicalChildren(current);
    } else if (hasComponent(current.node, 'instance')) {
      const tree = resolveInstanceTree({
        pageId,
        graph,
        components,
        instanceId: current.node.id,
      });
      projectedNode = tree?.root.node ?? current.node;
      const grouped = groupLogicalChildren(tree?.layers ?? []);
      children = (grouped.get(key) ?? []).map((child) => ({
        target: child.target,
        node: child.node,
        depth: current.depth + 1,
        logicalChildren: grouped,
      }));
    } else {
      children = physicalChildren(
        graph,
        current.node,
        current.depth + 1,
        branchFilter?.hiddenBranches,
      );
    }

    result.push({
      target: current.target,
      key,
      node: projectedNode,
      depth: current.depth,
      hasChildren: children.length > 0,
      draggable: current.target.kind === 'node',
    });

    if (!collapsedKeys.has(key)) {
      for (const child of children) stack.push(child);
    }
  }

  return result;
}

/** Matching authored nodes keep their tree order, including inside collapsed branches. */
export function buildMatchingLayerTreeProjection({
  pageId,
  graph,
  components,
  rootIds,
  matches,
}: Omit<BuildLayerTreeProjectionInput, 'collapsedKeys'> & {
  matches: ReadonlySet<string>;
}): LayerTreeItem[] {
  if (matches.size === 0) return [];
  const branches = new Set(matches);
  for (const id of matches) {
    let parentId = graph.getNode(id)?.parentId;
    while (parentId && !branches.has(parentId)) {
      branches.add(parentId);
      parentId = graph.getNode(parentId)?.parentId;
    }
  }

  const result: LayerTreeItem[] = [];
  const stack = rootIds.filter((id) => branches.has(id));
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (matches.has(id)) {
      const node = graph.getNode(id);
      if (node) {
        const target = nodeSceneTarget(id);
        result.push({
          target,
          key: sceneTargetKey(target),
          node: hasComponent(node, 'instance')
            ? resolveEffectiveInstanceRoot({
                pageId,
                components,
                rootInstance: node,
              }).node
            : node,
          depth: 0,
          hasChildren: false,
          draggable: false,
        });
      }
    }
    for (const childId of graph.getChildIds(id)) {
      if (branches.has(childId)) stack.push(childId);
    }
  }
  return result;
}
