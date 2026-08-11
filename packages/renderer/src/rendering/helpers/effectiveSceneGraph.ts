import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import type { LocalSceneView, SceneGraphLike } from '@repo/engine/scene';

export type EffectiveTransformPatches = ReadonlyMap<
  string,
  Partial<TransformComponent>
>;

const NO_TRANSFORM_PATCHES: EffectiveTransformPatches = new Map();

/**
 * Read-only SceneGraph projection of the complete LocalScene view.
 *
 * Node component overrides, ghosts, visibility, effective parents, sibling
 * order, and optional caller-owned transform patches are projected through the
 * same graph surface so geometry algorithms cannot accidentally mix committed
 * nodes with preview hierarchy.
 */
export function effectiveSceneGraph(
  graph: SceneGraphLike,
  localScene: LocalSceneView,
  transformPatches: EffectiveTransformPatches = NO_TRANSFORM_PATCHES,
): SceneGraphLike {
  const getNode = (id: string): BaseNode | undefined => {
    const node = localScene.getEffectiveNode(id);
    const parentId = localScene.getEffectiveParent(id);
    if (!node || parentId === undefined) return undefined;
    const transform = transformPatches.get(id);
    if (!transform && node.parentId === parentId) return node;
    return {
      ...node,
      parentId,
      components: transform
        ? {
            ...node.components,
            transform: { ...node.components.transform, ...transform },
          }
        : node.components,
    };
  };
  const getChildIds = (parentId: string | null): readonly string[] =>
    localScene.getEffectiveChildEntries(parentId).map(({ id }) => id);
  const getChildren = (parentId: string): BaseNode[] =>
    getChildIds(parentId)
      .map(getNode)
      .filter((node): node is BaseNode => node !== undefined);
  const getParent = (id: string): BaseNode | null => {
    const parentId = getNode(id)?.parentId;
    return parentId ? (getNode(parentId) ?? null) : null;
  };
  const getAncestors = (id: string): BaseNode[] => {
    const ancestors: BaseNode[] = [];
    let current = getParent(id);
    while (current) {
      ancestors.push(current);
      current = getParent(current.id);
    }
    return ancestors;
  };
  const getDescendants = (id: string): BaseNode[] => {
    const descendants: BaseNode[] = [];
    const visit = (parentId: string): void => {
      for (const child of getChildren(parentId)) {
        descendants.push(child);
        visit(child.id);
      }
    };
    visit(id);
    return descendants;
  };

  return Object.assign(Object.create(graph) as SceneGraphLike, {
    getNode,
    getNodeLive: getNode,
    getParent,
    getChildren,
    getChildIds,
    getChildEntries: (parentId: string | null) =>
      localScene
        .getEffectiveChildEntries(parentId)
        .map(({ id, index }) => ({ id, index })),
    getAncestors,
    getDescendants,
    getRootIds: () => getChildIds(null),
  });
}
