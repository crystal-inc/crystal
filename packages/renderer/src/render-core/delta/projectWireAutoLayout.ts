import type { SceneNodeSnapshot } from '@repo/engine/nodes';
import {
  resolveInstanceTreeResult,
  type ResolveInstanceTreeResult,
  LocalScene,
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
import {
  readSettledFixedRoot,
  isSettledFixedRootNode,
} from '../../systems/sceneGeometry/settledFixedRoot';
const nativeEmptyBase = LocalScene.readNativeEmptyBase;

function sameGeometry(
  left: SceneNodeSnapshot,
  right: SceneNodeSnapshot,
): boolean {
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
  readonly nodes: ReadonlyMap<string, SceneNodeSnapshot>;
  /** Results already resolved against this exact effective graph and text
   * projection. Encoding consumes them before this call-local batch ends. */
  readonly occurrences: ReadonlyMap<string, ResolveInstanceTreeResult>;
  /** Effective graph used by occurrence section collection for this batch. */
  readonly graph: Graph;
  /** Component reader whose active-page source nodes use the effective view. */
  readonly resolution: InstanceOverrideResolutionContext | undefined;
}

export function projectWireAutoLayout<Graph extends SceneGraphLike>(
  inputNodes: readonly SceneNodeSnapshot[],
  graph: Graph,
  resolution: InstanceOverrideResolutionContext | undefined,
  effectiveScene?: Pick<
    LocalScene,
    'getEffectiveNode' | 'getEffectiveParentId' | 'getEffectiveChildEntries'
  >,
  textProjection?: InstanceTextLayoutProjection,
): WireAutoLayoutProjection<Graph> {
  const inputById = new Map(inputNodes.map((node) => [node.id, node]));
  const effectiveNode = (id: string): SceneNodeSnapshot | undefined => {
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
  const projectionGraph = new Proxy(graph, {
    get(target, property) {
      if (property === 'getNode' || property === 'getNodeLive') {
        return effectiveNode;
      }
      if (property === 'getChildIds' && effectiveScene !== undefined) {
        return (parentId: string) =>
          effectiveScene
            .getEffectiveChildEntries(parentId)
            .map(({ node }) => node.id);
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
  const nodes = new Map<string, SceneNodeSnapshot>();
  const occurrences = new Map<string, ResolveInstanceTreeResult>();
  const effective = (source: SceneNodeSnapshot): SceneNodeSnapshot => {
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
  for (const node of inputNodes) effective(effectiveNode(node.id) ?? node);

  const containers = inputNodes.filter(
    (node) => node.components.children?.flexLayout !== undefined,
  );
  // The full existing input/effective/getter phase has completed. Only these
  // private maps are inspected: an unowned row's parent is never read here.
  const settledRoot = readSettledFixedRoot(graph);
  let settled =
    settledRoot !== undefined &&
    (effectiveScene === undefined || nativeEmptyBase(effectiveScene, graph)) &&
    inputById.has(settledRoot) &&
    nodes.size === inputById.size &&
    nodes.size === graph.getChildIds(settledRoot).length + 1;
  if (settled) {
    for (const [id, node] of nodes) {
      if (
        inputById.get(id) !== node ||
        !isSettledFixedRootNode(graph, id, node, settledRoot!)
      ) {
        settled = false;
        break;
      }
    }
  }
  for (let pass = 0; pass < 16; pass += 1) {
    const beforePass = new Map(nodes);
    for (const sourceContainer of [...containers].reverse()) {
      const container = effective(
        effectiveNode(sourceContainer.id) ?? sourceContainer,
      );
      // Keep the source-container id/effective read and the pinned Proxy view.
      // A getter may have written since admission, so recheck before skipping.
      if (
        settled &&
        readSettledFixedRoot(graph) === settledRoot &&
        container === nodes.get(settledRoot!) &&
        (effectiveScene === undefined || nativeEmptyBase(effectiveScene, graph))
      )
        continue;
      const children = (
        effectiveScene
          ?.getEffectiveChildEntries(container.id)
          .map(({ node }) => node) ??
        graph.getChildIds(container.id).flatMap((id) => {
          const child = graph.getNode(id);
          return child === undefined ? [] : [child];
        })
      ).map((child) => effective(effectiveNode(child.id) ?? child));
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
        if (sameGeometry(child, nextChild)) continue;
        nodes.set(childId, nextChild);
      }
    }
    // A nested Hug container can shrink before its parent assigns Fill again.
    // Convergence concerns the complete pass, not those intermediate sizes.
    if (
      beforePass.size === nodes.size &&
      [...nodes].every(([id, node]) => {
        const before = beforePass.get(id);
        return before !== undefined && sameGeometry(before, node);
      })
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
