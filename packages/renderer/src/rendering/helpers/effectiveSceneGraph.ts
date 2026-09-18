import {
  hasComponent,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { noteInteractionOp } from '../../interactions/interactionCost';
import {
  resolveEffectiveInstanceRoot,
  type ComponentIndexReader,
  type LocalSceneView,
  type SceneGraphLike,
} from '@repo/engine/scene';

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
  // Counted here rather than at the call sites: the question this answers is
  // how often the projection HAPPENS, which is not the same as how often any
  // one caller meant to ask for it.
  noteInteractionOp('effectiveSceneGraph');
  const project = (node: BaseNode | undefined): BaseNode | undefined => {
    if (!node) return undefined;
    const id = node.id;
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
  const getNode = (id: string): BaseNode | undefined =>
    project(localScene.getEffectiveNode(id));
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
    getAllNodes: () => {
      const nodes = new Map<string, BaseNode>();
      for (const node of localScene.getEffectiveNodes()) {
        const projected = project(node);
        if (projected) nodes.set(projected.id, projected);
      }
      return nodes;
    },
  });
}

/**
 * Read-only graph view whose concrete instance roots expose the same effective
 * source-owned fields and canonical overrides as target resolution. Topology is
 * unchanged; only node reads are projected.
 */
export function effectiveInstanceRootGraph(input: {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
}): SceneGraphLike {
  const project = (node: BaseNode | undefined): BaseNode | undefined =>
    node && hasComponent(node, 'instance')
      ? resolveEffectiveInstanceRoot({
          pageId: input.pageId,
          components: input.components,
          rootInstance: node,
        }).node
      : node;
  const getNode = (id: string): BaseNode | undefined =>
    project(input.graph.getNode(id));
  const getChildren = (parentId: string): BaseNode[] =>
    input.graph
      .getChildIds(parentId)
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
  return Object.assign(Object.create(input.graph) as SceneGraphLike, {
    getNode,
    getNodeLive: getNode,
    getChildren,
    getParent,
    getAncestors,
    getDescendants,
    getAllNodes: () => {
      const nodes = new Map<string, BaseNode>();
      for (const [id, node] of input.graph.getAllNodes()) {
        const projected = project(node);
        if (projected) nodes.set(id, projected);
      }
      return nodes;
    },
  });
}
