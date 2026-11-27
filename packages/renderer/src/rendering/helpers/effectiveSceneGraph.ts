import {
  hasComponent,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { noteInteractionOp } from '../../interactions/interactionCost';
import {
  createPageInstanceTreeWorkBudget,
  resolveEffectiveInstanceRoot,
  resolveInstanceTreeResult,
  type ComponentIndexReader,
  type InstanceTreeWorkBudget,
  type ResolveInstanceTreeInput,
  LocalScene,
  type LocalSceneView,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { projectedSceneGraph } from './projectedSceneGraph';
import { projectedComponentIndex } from './projectedComponentIndex';
import {
  projectInstanceLayoutNode,
  type InstanceTextLayoutProjection,
} from '../../systems/sceneGeometry/instanceTextLayoutProjection';

export type EffectiveTransformPatches = ReadonlyMap<
  string,
  Partial<TransformComponent>
>;

export interface ResolvedInstanceGeometryGraph extends SceneGraphLike {
  /** Call-local admission outcomes; the geometry coordinator owns rescheduling. */
  readonly textProjection?: InstanceTextLayoutProjection;
  /** First instance whose occurrence projection exceeded the shared budget. */
  /** Resolution reads overrides, variants and possibly another page without exact source permits. */
  readonly hasUnprovedGeometryInput: (nodeId: string) => boolean;
  readonly rejectedInstanceId: () => string | undefined;
  /**
   * A node's parent without resolving it: resolution never moves a node, so
   * walking the hierarchy (depth ordering) costs no instance walk.
   */
  readonly parentIdOf: (nodeId: string) => string | null | undefined;
}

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
    localScene.getEffectiveChildIds(parentId);
  return projectedSceneGraph(graph, getNode, {
    getChildIds,
    getChildEntries: (parentId: string | null) =>
      localScene
        .getEffectiveChildEntries(parentId)
        .map(({ id, index }) => ({ id, index })),
    getRootIds: () => getChildIds(null),
    getNodeCount: () => localScene.getEffectiveNodeCount?.(),
    getAllNodes: () => {
      // An empty overlay over this very graph projects every node to itself:
      // the committed map IS the answer, without copying a large page.
      if (
        transformPatches.size === 0 &&
        LocalScene.readNativeEmptyBase(localScene, graph)
      )
        return graph.getAllNodes();
      // Projection changes a node only where its effective parent differs
      // from its own (a reparent claim) or a transform patch names it.
      const nodes = localScene.getEffectiveNodeMap();
      const projectAt = (id: string): void => {
        const node = nodes.get(id);
        if (!node) return;
        const projected = project(node);
        if (projected) nodes.set(id, projected);
        else nodes.delete(id);
      };
      for (const id of localScene.reparentedIds()) projectAt(id);
      for (const id of transformPatches.keys()) projectAt(id);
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
  const components = projectedComponentIndex(
    input.pageId,
    input.graph,
    input.components,
  );
  const projected = new Map<string, BaseNode | undefined>();
  const project = (node: BaseNode | undefined): BaseNode | undefined =>
    node && hasComponent(node, 'instance')
      ? resolveEffectiveInstanceRoot({
          pageId: input.pageId,
          components,
          rootInstance: node,
        }).node
      : node;
  const getNode = (id: string): BaseNode | undefined => {
    if (projected.has(id)) return projected.get(id);
    const node = project(input.graph.getNode(id));
    projected.set(id, node);
    return node;
  };
  return projectedSceneGraph(input.graph, getNode, {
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

/**
 * Read-only graph whose concrete instance roots expose their fully settled
 * occurrence geometry. Unlike {@link effectiveInstanceRootGraph}, this runs
 * the source subtree's current layout projection, so an overridden padding or
 * gap can change the root box an enclosing physical Auto Layout must reserve.
 */
export function resolvedInstanceGeometryGraph(input: {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  /** Caller-owned aggregate guard for all instance roots projected by this view. */
  readonly workBudget?: InstanceTreeWorkBudget;
  /** One caller-owned text admission ledger for this read view. */
  readonly textProjection?: InstanceTextLayoutProjection;
  /** Resolutions shared with the caller's other readers. */
  readonly memo?: ResolveInstanceTreeInput['memo'];
}): ResolvedInstanceGeometryGraph {
  const components = projectedComponentIndex(
    input.pageId,
    input.graph,
    input.components,
  );
  const projected = new Map<string, BaseNode | undefined>();
  let workBudget = input.workBudget;
  let rejectedInstanceId: string | undefined;
  const graph = projectedSceneGraph(input.graph, (id) => {
    if (projected.has(id)) return projected.get(id);
    const source = input.graph.getNode(id);
    if (!source || !hasComponent(source, 'instance')) {
      projected.set(id, source);
      return source;
    }
    // Every page admits the default allowance. Only a view that spends it
    // needs its exact cardinality, including hidden nodes and preview ghosts.
    workBudget ??= createPageInstanceTreeWorkBudget(
      () => input.graph.getNodeCount?.() ?? input.graph.getAllNodes().size,
    );
    const result = resolveInstanceTreeResult({
      pageId: input.pageId,
      graph: input.graph,
      components,
      instanceId: id,
      workBudget,
      memo: input.memo,
      projectLayoutNode: (node, occurrenceKey, sourceNode) =>
        projectInstanceLayoutNode(
          input.textProjection,
          id,
          node,
          occurrenceKey,
          sourceNode,
        ),
    });
    if (result.status === 'rejected') rejectedInstanceId ??= id;
    const node = result.status === 'resolved' ? result.tree.root.node : source;
    projected.set(id, node);
    return node;
  });
  return Object.assign(graph, {
    textProjection: input.textProjection,
    rejectedInstanceId: () => rejectedInstanceId,
    hasUnprovedGeometryInput: (id: string) =>
      isInstanceGeometryInput(input.graph, id),
    parentIdOf: (id: string) => input.graph.getNode(id)?.parentId,
  });
}

/** Instance-root inputs also depend on overrides and component sources. */
export function isInstanceGeometryInput(
  graph: Pick<SceneGraphLike, 'getNode'>,
  nodeId: string,
): boolean {
  return Boolean(graph.getNode(nodeId)?.components.instance);
}

/** Explicit adapter metadata; equality to a canonical box does not prove provenance. */
export function hasUnprovedInstanceGeometry(
  graph: SceneGraphLike,
  id: string,
): boolean {
  const resolved = graph as Partial<ResolvedInstanceGeometryGraph>;
  return resolved.hasUnprovedGeometryInput?.(id) ?? false;
}
