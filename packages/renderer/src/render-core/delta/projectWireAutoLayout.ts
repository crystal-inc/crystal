import type { BaseNode } from '@repo/engine/nodes';
import {
  resolveInstanceTreeResult,
  type ResolveInstanceTreeResult,
  type LocalScene,
  type SceneGraph,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import type { InstanceOverrideResolutionContext } from './instanceOverrideWire';
import {
  projectInstanceLayoutNode,
  type InstanceTextLayoutProjection,
} from './instanceTextLayoutProjection';

function sameGeometry(left: BaseNode, right: BaseNode): boolean {
  const a = left.components.transform;
  const b = right.components.transform;
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

/** Resolve instance roots, then settle any enclosing physical Flex islands for
 * one wire batch without persisting derived geometry into the document. */
export interface WireAutoLayoutProjection<
  Graph extends SceneGraphLike = SceneGraph,
> {
  readonly nodes: ReadonlyMap<string, BaseNode>;
  /** Results already resolved against this exact effective graph and text
   * projection. Encoding consumes them before this call-local batch ends. */
  readonly occurrences: ReadonlyMap<string, ResolveInstanceTreeResult>;
  /** Effective graph used by occurrence section collection for this batch. */
  readonly graph: Graph;
  /** Component reader whose active-page source nodes use the effective view. */
  readonly resolution: InstanceOverrideResolutionContext | undefined;
}

export function projectWireAutoLayout<Graph extends SceneGraphLike>(
  inputNodes: readonly BaseNode[],
  graph: Graph,
  resolution: InstanceOverrideResolutionContext | undefined,
  effectiveScene?: Pick<
    LocalScene,
    'getEffectiveNode' | 'getEffectiveParentId' | 'getEffectiveChildEntries'
  >,
  textProjection?: InstanceTextLayoutProjection,
): WireAutoLayoutProjection<Graph> {
  const inputById = new Map(inputNodes.map((node) => [node.id, node]));
  const effectiveNode = (id: string): BaseNode | undefined => {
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
          components: new Proxy(resolution.components, {
            get(target, property) {
              if (property === 'resolveComponentSet') {
                return (address: { pageId: string; nodeId: string }) => {
                  const source = target.resolveComponentSet(address);
                  if (
                    source === undefined ||
                    source.address.pageId !== resolution.pageId
                  ) {
                    return source;
                  }
                  return {
                    ...source,
                    node: effectiveNode(source.address.nodeId) ?? source.node,
                    scene: projectionGraph,
                  };
                };
              }
              if (property === 'getComponentSet') {
                return (address: { pageId: string; nodeId: string }) => {
                  const componentSet = target.getComponentSet(address);
                  return address.pageId === resolution.pageId &&
                    componentSet !== undefined
                    ? effectiveNode(componentSet.id)
                    : componentSet;
                };
              }
              if (property === 'getVariant') {
                return (address: {
                  pageId: string;
                  componentSetId: string;
                  variantId: string;
                }) => {
                  const variant = target.getVariant(address);
                  return address.pageId === resolution.pageId &&
                    variant !== undefined
                    ? effectiveNode(variant.id)
                    : variant;
                };
              }
              if (property === 'getVariantLayer') {
                return (
                  address: Parameters<typeof target.getVariantLayer>[0],
                ) => {
                  const layer = target.getVariantLayer(address);
                  return address.pageId === resolution.pageId &&
                    layer !== undefined
                    ? effectiveNode(layer.id)
                    : layer;
                };
              }
              const value = Reflect.get(target, property, target) as unknown;
              return typeof value === 'function'
                ? (value as (...args: unknown[]) => unknown).bind(target)
                : value;
            },
          }),
        };
  const nodes = new Map<string, BaseNode>();
  const occurrences = new Map<string, ResolveInstanceTreeResult>();
  const effective = (source: BaseNode): BaseNode => {
    const existing = nodes.get(source.id);
    if (existing !== undefined) return existing;
    let node = source;
    if (
      source.components.instance !== undefined &&
      effectiveResolution !== undefined
    ) {
      const occurrenceResult = resolveInstanceTreeResult({
        pageId: effectiveResolution.pageId,
        graph: projectionGraph,
        components: effectiveResolution.components,
        instanceId: source.id,
        projectLayoutNode: (node, occurrenceKey, sourceNode) =>
          projectInstanceLayoutNode(
            textProjection,
            source.id,
            node,
            occurrenceKey,
            sourceNode,
          ),
      });
      occurrences.set(source.id, occurrenceResult);
      if (occurrenceResult.status === 'rejected') {
        throw new Error(
          `Instance ${source.id} layout projection failed; refusing stale native geometry`,
        );
      }
      if (occurrenceResult.status === 'unavailable') {
        nodes.set(source.id, source);
        return source;
      }
      const occurrence = occurrenceResult.tree;
      node = {
        ...source,
        components: {
          ...source.components,
          transform: occurrence.root.node.components.transform,
        },
      };
    }
    nodes.set(source.id, node);
    return node;
  };
  /** The batch's settled node for `id`, projecting it on first sight. */
  const effectiveOf = (id: string, fallback: BaseNode): BaseNode =>
    nodes.get(id) ?? effective(effectiveNode(id) ?? fallback);
  for (const node of inputNodes) effectiveOf(node.id, node);

  // Containers settle innermost-first (input order is parents first).
  const containers = inputNodes
    .filter((node) => node.components.children?.flexLayout !== undefined)
    .reverse();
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
  for (let pass = 0; pass < 16; pass += 1) {
    // Convergence concerns the complete pass: no node joined the batch and
    // every node the pass rewrote ends with its geometry from before it. Only
    // rewritten nodes are remembered (their first value this pass) instead of
    // copying the whole batch per pass.
    const sizeBeforePass = nodes.size;
    const rewritten = new Map<string, BaseNode | undefined>();
    const rewrite = (id: string, node: BaseNode): void => {
      if (!rewritten.has(id)) rewritten.set(id, nodes.get(id));
      nodes.set(id, node);
    };
    for (const sourceContainer of containers) {
      const container = effectiveOf(sourceContainer.id, sourceContainer);
      const children = effectiveChildren(container.id).map((child) =>
        effectiveOf(child.id, child),
      );
      const authored = createRuntimeFlexState(
        container,
        children,
        { surface: 'render-wire', revision: 'crystal-flex-1' },
        container.components.appearance.visible,
      );
      if (authored === null) continue;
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
      if (!sameGeometry(container, nextContainer)) {
        rewrite(container.id, nextContainer);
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
        if (sameGeometry(child, nextChild)) continue;
        rewrite(childId, nextChild);
      }
    }
    // A nested Hug container can shrink before its parent assigns Fill again.
    // Convergence concerns the complete pass, not those intermediate sizes.
    if (
      nodes.size === sizeBeforePass &&
      [...rewritten].every(
        ([id, before]) =>
          before !== undefined && sameGeometry(before, nodes.get(id)!),
      )
    ) {
      return {
        nodes,
        occurrences,
        graph: projectionGraph,
        resolution: effectiveResolution,
      };
    }
  }
  throw new Error('Wire Auto Layout projection did not converge');
}
