import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import { devTrace } from '@repo/shared';
import { projectedComponentIndex } from '../../rendering/helpers/projectedComponentIndex';
import {
  resolveInstanceTreeResult,
  visitSceneHierarchy,
  type ResolveInstanceTreeResult,
  type LocalScene,
  type SceneGraph,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  settleNestedFlexLayout,
  type FlexBoxChange,
  canonicalizeFlexState,
  createRuntimeFlexState,
  followsParentFlexMode,
  resolveFlexLayout,
} from '@repo/engine/layout';
import type { InstanceOverrideResolutionContext } from './instanceOverrideWire';
import type { InstanceTextLayoutProjection } from '../../systems/sceneGeometry/instanceTextLayoutProjection';

/** Resolve instance roots, then settle any enclosing physical Flex islands for
 * one wire batch without persisting derived geometry into the document. */
export interface WireAutoLayoutProjection<
  Graph extends SceneGraphLike = SceneGraph,
> {
  readonly nodes: ReadonlyMap<string, BaseNode>;
  /** Every node as it entered the batch, before any Flex solve. */
  readonly entered: ReadonlyMap<string, BaseNode>;
  /** The Flex containers settled: the input's, plus every container a solve
   * gave a new allocation (see `ReflowBaseline`). */
  readonly containerIds: ReadonlySet<string>;
  /** Results already resolved against this exact effective graph and text
   * projection. Encoding consumes them before this call-local batch ends. */
  readonly occurrences: ReadonlyMap<string, ResolveInstanceTreeResult>;
  /**
   * The occurrence an active-page instance is on the wire with: the batch's,
   * or for one the batch does not carry, at the box it was last sent at.
   */
  readonly sentOccurrence: (instanceId: string) => ResolveInstanceTreeResult;
  /** Effective graph used by occurrence section collection for this batch. */
  readonly graph: Graph;
  /** Component reader whose active-page source nodes use the effective view. */
  readonly resolution: InstanceOverrideResolutionContext | undefined;
  /**
   * False when Flex allocations exhaust their convergence budget. `nodes`
   * then carries the batch's geometry from before any Flex solve (instances
   * still resolved), as the scene geometry projection keeps stored geometry
   * when it cannot settle: a layout that never settles must not take the rest
   * of the page off the wire with it.
   */
  readonly converged: boolean;
  readonly passes: number;
}

const MAX_TRACED_UNSETTLED_IDS = 16;

/**
 * The box a node's children were last laid out for, when that is not the box
 * it entered the batch with (a wire mirror still holding an earlier projected
 * allocation). A container whose solve gives a child container a size
 * different from this baseline pulls that child into the settlement, so a
 * changed allocation reaches the descendants it moves, and only those.
 */
export type ReflowBaseline = (
  id: string,
) => Readonly<TransformComponent> | undefined;

export function projectWireAutoLayout<Graph extends SceneGraphLike>(
  inputNodes: readonly BaseNode[],
  graph: Graph,
  resolution: InstanceOverrideResolutionContext | undefined,
  effectiveScene?: Pick<
    LocalScene,
    'getEffectiveNode' | 'getEffectiveParentId' | 'getEffectiveChildEntries'
  >,
  textProjection?: InstanceTextLayoutProjection,
  reflowBaseline?: ReflowBaseline,
): WireAutoLayoutProjection<Graph> {
  const inputById = new Map(inputNodes.map((node) => [node.id, node]));
  // Instances the settlement gave a new box: re-resolved at that box.
  const settledInstances = new Map<string, BaseNode>();
  const effectiveNode = (id: string): BaseNode | undefined => {
    const settled = settledInstances.get(id);
    if (settled !== undefined) return settled;
    const node =
      inputById.get(id) ??
      effectiveScene?.getEffectiveNode(id) ??
      graph.getNode(id);
    if (node === undefined) return undefined;
    const parentId = effectiveScene?.getEffectiveParentId(id);
    return parentId === undefined || parentId === node.parentId
      ? node
      : { ...node, parentId };
  };
  // Every instance of a component re-walks that component's source subtree,
  // so the same parents are asked for repeatedly. The hierarchy does not change
  // during one wire batch: call-local scratch, dropped with the projection.
  const childIdsByParent = new Map<string, readonly string[]>();
  const effectiveChildIds = (parentId: string): readonly string[] => {
    let ids = childIdsByParent.get(parentId);
    if (ids === undefined) {
      ids = effectiveScene!
        .getEffectiveChildEntries(parentId)
        .map(({ node }) => node.id);
      childIdsByParent.set(parentId, ids);
    }
    return ids;
  };
  const projectionGraph = new Proxy(graph, {
    get(target, property) {
      if (property === 'getNode' || property === 'getNodeLive') {
        return effectiveNode;
      }
      if (property === 'getChildIds' && effectiveScene !== undefined) {
        return effectiveChildIds;
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  const effectiveResolution =
    resolution === undefined
      ? undefined
      : {
          ...resolution,
          components: projectedComponentIndex(
            resolution.pageId,
            projectionGraph,
            resolution.components,
          ),
        };
  /** Give an instance the box the settlement decided, in this batch's view. */
  const settleInstance = (id: string, node: BaseNode | undefined): void => {
    if (node === undefined) settledInstances.delete(id);
    else settledInstances.set(id, node);
    // An instance can itself be a layer of a component.
    effectiveResolution?.memo?.memo.changed(id);
  };
  const resolveOccurrence = (instanceId: string) => {
    const result = resolveInstanceTreeResult({
      pageId: effectiveResolution!.pageId,
      graph: projectionGraph,
      components: effectiveResolution!.components,
      instanceId,
      memo: effectiveResolution!.memo,
      projectLayoutNode: textProjection?.project,
    });
    occurrences.set(instanceId, result);
    if (result.status === 'rejected') {
      throw new Error(
        `Instance ${instanceId} layout projection failed; refusing stale native geometry`,
      );
    }
    return result;
  };
  const sentOccurrence = (instanceId: string): ResolveInstanceTreeResult => {
    const carried = occurrences.get(instanceId);
    if (carried !== undefined) return carried;
    const node = effectiveNode(instanceId);
    const transform = reflowBaseline?.(instanceId);
    if (node !== undefined && transform !== undefined)
      settleInstance(instanceId, {
        ...node,
        components: { ...node.components, transform: { ...transform } },
      });
    return resolveOccurrence(instanceId);
  };
  const nodes = new Map<string, BaseNode>();
  // Each node as it entered the batch, before any Flex solve rewrote it.
  const unsolved = new Map<string, BaseNode>();
  const occurrences = new Map<string, ResolveInstanceTreeResult>();
  // The box each resolved occurrence was last laid out at.
  const occurrenceBoxes = new Map<string, { width: number; height: number }>();
  const effective = (source: BaseNode): BaseNode => {
    const existing = nodes.get(source.id);
    if (existing !== undefined) return existing;
    let node = source;
    if (
      source.components.instance !== undefined &&
      effectiveResolution !== undefined
    ) {
      const occurrenceResult = resolveOccurrence(source.id);
      if (occurrenceResult.status === 'unavailable') {
        nodes.set(source.id, source);
        unsolved.set(source.id, source);
        return source;
      }
      const occurrence = occurrenceResult.tree;
      const { width, height } = occurrence.root.node.components.transform;
      occurrenceBoxes.set(source.id, { width, height });
      node = {
        ...source,
        components: {
          ...source.components,
          transform: occurrence.root.node.components.transform,
          appearance: occurrence.root.node.components.appearance,
        },
      };
    }
    nodes.set(source.id, node);
    unsolved.set(source.id, node);
    return node;
  };
  /** The batch's settled node for `id`, projecting it on first sight. */
  const effectiveOf = (id: string, fallback: BaseNode): BaseNode =>
    nodes.get(id) ?? effective(effectiveNode(id) ?? fallback);
  for (const node of inputNodes) effectiveOf(node.id, node);

  // Incremental records and departure branches can arrive in either order.
  // Settle innermost-first so the reverse sweep can push allocations down.
  const nested = new Map<string, BaseNode[]>();
  for (const [id, node] of inputById) {
    if (node.components.children?.flexLayout) nested.set(id, []);
  }
  const roots: BaseNode[] = [];
  for (const id of nested.keys()) {
    const node = effectiveNode(id)!;
    const parentId = node.parentId;
    const siblings = parentId == null ? undefined : nested.get(parentId);
    if (siblings) siblings.push(node);
    else roots.push(node);
  }
  const containers: BaseNode[] = [];
  visitSceneHierarchy(
    roots,
    (node) => nested.get(node.id),
    (node) => containers.push(node),
  );
  // Each container's effective children. Nothing in this call mutates the
  // hierarchy, so every pass reads the same list; call-local scratch.
  const childrenOf = new Map<string, readonly BaseNode[]>();
  const effectiveChildren = (containerId: string): readonly BaseNode[] => {
    let children = childrenOf.get(containerId);
    if (children === undefined) {
      children =
        effectiveScene
          ?.getEffectiveChildEntries(containerId)
          .map(({ node }) => node) ??
        graph.getChildIds(containerId).flatMap((id) => {
          const child = graph.getNode(id);
          return child === undefined ? [] : [child];
        });
      childrenOf.set(containerId, children);
    }
    return children;
  };
  const containerIds = new Set(containers.map((node) => node.id));
  /**
   * Lay an occurrence out again at the box its parent just gave it (a Fill
   * allocation), and give it back the size its layers then take: content that
   * wraps at the new width changes a Hug height, which its parent lays out
   * again in the next pass. Bounded by the settlement's solve budget.
   */
  const refitOccurrence = (
    id: string,
    parentId: string,
    changed: FlexBoxChange<string>,
  ) => {
    const at = occurrenceBoxes.get(id);
    if (at === undefined) return;
    const solved = nodes.get(id)!;
    const box = solved.components.transform;
    if (box.width === at.width && box.height === at.height) return;
    settleInstance(id, solved);
    const result = resolveOccurrence(id);
    if (result.status !== 'resolved') {
      occurrenceBoxes.set(id, { width: box.width, height: box.height });
      return;
    }
    const { width, height } = result.tree.root.node.components.transform;
    occurrenceBoxes.set(id, { width, height });
    if (width === box.width && height === box.height) return;
    const fitted = { ...box, width, height };
    if (changed(id, parentId, box, fitted))
      nodes.set(id, {
        ...solved,
        components: { ...solved.components, transform: fitted },
      });
  };
  /**
   * Bring into the settlement each child container whose box (as the parent
   * just placed it, or as it entered when the parent places nothing) differs
   * from the box its children were last laid out for, or whose layout may
   * differ in the same box (`followsParentFlexMode`). Hidden and absolute
   * children too: a bulk solves every container, whatever places it.
   */
  const reachReallocated = (
    parent: BaseNode,
    children: readonly BaseNode[],
    reach: (id: string, parent: string) => void,
  ) => {
    const parentLayout = parent.components.children?.flexLayout;
    for (const { id } of children) {
      if (containerIds.has(id)) continue;
      const child = nodes.get(id)!;
      if (child.components.children?.flexLayout === undefined) continue;
      const baseline =
        reflowBaseline?.(id) ?? unsolved.get(id)!.components.transform;
      const next = child.components.transform;
      if (
        next.width === baseline.width &&
        next.height === baseline.height &&
        !(parentLayout && followsParentFlexMode(child, parentLayout))
      )
        continue;
      containerIds.add(id);
      reach(id, parent.id);
    }
  };
  const settlement = settleNestedFlexLayout(
    containers.map((node) => node.id),
    (id, changed, reach) => {
      // A reached container was projected when its parent placed it.
      const container = effectiveOf(id, inputById.get(id) ?? nodes.get(id)!);
      const children = effectiveChildren(container.id).map((child) =>
        effectiveOf(child.id, child),
      );
      const authored = createRuntimeFlexState(
        container,
        children,
        { surface: 'render-wire', revision: 'crystal-flex-1' },
        container.components.appearance.visible,
        undefined,
        (container.parentId
          ? effectiveNode(container.parentId)?.components.children?.flexLayout
          : null) ?? null,
      );
      if (authored === null) {
        // Nothing here is laid out, but a child container may still owe the
        // mirror its own solve.
        reachReallocated(container, children, reach);
        return true;
      }
      const canonical = canonicalizeFlexState(authored);
      if (
        canonical.diagnostics.length > 0 ||
        canonical.truncatedDiagnosticCount > 0
      ) {
        throw new Error(`Auto Layout projection failed for ${container.id}`);
      }
      const result = resolveFlexLayout(canonical.state);
      if (result.diagnostics.length > 0) {
        throw new Error(`Auto Layout projection failed for ${container.id}`);
      }
      const nextContainer = {
        ...container,
        components: {
          ...container.components,
          transform: { ...container.components.transform, ...result.container },
        },
      };
      if (
        changed(
          container.id,
          container.parentId,
          container.components.transform,
          nextContainer.components.transform,
        )
      ) {
        nodes.set(container.id, nextContainer);
      }
      for (const [childId, geometry] of result.items) {
        const child = nodes.get(childId);
        if (child === undefined) continue;
        const nextChild = {
          ...child,
          components: {
            ...child.components,
            transform: { ...child.components.transform, ...geometry },
          },
        };
        if (
          changed(
            childId,
            container.id,
            child.components.transform,
            nextChild.components.transform,
          )
        ) {
          nodes.set(childId, nextChild);
        }
        refitOccurrence(childId, container.id, changed);
      }
      reachReallocated(container, children, reach);
      return true;
    },
  );
  if (settlement.converged) {
    // A parent refits its occurrences as it places them; an instance whose
    // box the settlement changed otherwise (one laid out as a container
    // itself) still gets layers that match the box it is emitted at.
    for (const [id, at] of occurrenceBoxes) {
      const solved = nodes.get(id)!;
      const box = solved.components.transform;
      if (box.width === at.width && box.height === at.height) continue;
      settleInstance(id, solved);
      resolveOccurrence(id);
    }
    return {
      nodes,
      entered: unsolved,
      containerIds,
      occurrences,
      sentOccurrence,
      graph: projectionGraph,
      resolution: effectiveResolution,
      converged: true,
      passes: settlement.passes,
    };
  }
  // The batch goes out at its entered boxes: lay each refitted occurrence out
  // at that box again, so its layers match what is emitted.
  const refitted = [...settledInstances.keys()];
  for (const id of refitted) settleInstance(id, undefined);
  for (const id of refitted) resolveOccurrence(id);
  devTrace('delta-serializer.layout-unsettled', () => ({
    passes: settlement.passes,
    unsettledCount: settlement.unsettled.length,
    unsettledIds: settlement.unsettled.slice(0, MAX_TRACED_UNSETTLED_IDS),
  }));
  return {
    nodes: unsolved,
    entered: unsolved,
    containerIds,
    occurrences,
    sentOccurrence,
    graph: projectionGraph,
    resolution: effectiveResolution,
    converged: false,
    passes: settlement.passes,
  };
}
