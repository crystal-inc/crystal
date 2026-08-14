import { strokeScalarWidth } from '@repo/paint';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  resolveEffectiveInstanceBody,
  resolveInstanceAppearanceWrapper,
} from '../scene';
import { resolveInstanceTreeWithWalkControl } from '../scene/resolvedInstanceTree';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getExportConfig } from '../nodes/typeConfig';
import {
  concatAffine,
  invertAffine,
  mapAffinePoint,
  nodeLocalAffine,
  IDENTITY_AFFINE,
  type Affine2D,
} from '../geometry/affine';
import { unionBounds as unionGeometryBounds } from '../geometry/bounds';
import { boundsFromPoints } from '../geometry/transform';
import type {
  SerializeSvgOptions,
  TextGeometryOccurrence,
  TextGeometryProvider,
} from './types';
import type { SerializeContext } from './context';
import {
  emitMarkupTree,
  type MarkupTreeNode,
  type MarkupTreeParts,
} from './emitMarkupTree';
import { expandEffectBounds, type EffectBounds } from './emitEffects';
import { SvgSceneWalkBudget, SvgSceneWalkFailure } from './walkSafety';

interface RegionNode extends MarkupTreeNode<BaseNode> {
  readonly outcomeNodeId: string;
  readonly transform: Affine2D;
  readonly instanceWrapper?: BaseNode;
  readonly instanceResolutionFailed: boolean;
  readonly children: () => readonly RegionNode[];
}

function physicalRegionKey(nodeId: string): string {
  return JSON.stringify(['physical', nodeId]);
}

function virtualRegionKey(instanceId: string, occurrenceKey: number): string {
  return JSON.stringify(['virtual', instanceId, occurrenceKey]);
}

export interface RegionNodeOverrides {
  readonly transform: Affine2D;
  readonly childCount: number;
  readonly effectBounds: EffectBounds;
  readonly clipDescendantsOnly: true;
  readonly textOccurrence: TextGeometryOccurrence;
  readonly omitBody?: true;
}

type EmitNodeParts = (
  node: BaseNode,
  overrides: RegionNodeOverrides,
) => MarkupTreeParts;

function instanceVariant(
  options: SerializeSvgOptions,
  node: BaseNode,
): BaseNode | undefined {
  const instance = node.components.instance;
  const scene = options.scene;
  if (!instance || !scene) return undefined;
  const source = scene.components.resolveComponentSet({
    pageId: scene.pageId,
    nodeId: instance.componentSetId,
  });
  return source
    ? scene.components.getVariant({
        pageId: source.address.pageId,
        componentSetId: source.address.nodeId,
        variantId: instance.variantId,
      })
    : undefined;
}

function resolvedInstanceRegionNode(
  graph: SceneGraphLike,
  options: SerializeSvgOptions,
  physical: BaseNode,
  budget: SvgSceneWalkBudget,
): RegionNode | undefined {
  const scene = options.scene;
  if (!scene || !hasComponent(physical, 'instance')) return undefined;
  // The resolver can still produce the physical root when its source lookup
  // misses. That is not a vectorized instance: without an active variant its
  // visual subtree would disappear while looking successful in the report.
  if (!instanceVariant(options, physical)) return undefined;
  const tree = resolveInstanceTreeWithWalkControl(
    {
      pageId: scene.pageId,
      graph,
      components: scene.components,
      instanceId: physical.id,
    },
    {
      visit: () => budget.visit(),
      preflight: (pending) => budget.preflight(pending),
      allocate: (units) => budget.allocate(units),
      cycle: () => {
        throw new SvgSceneWalkFailure('cycle');
      },
    },
  );
  if (!tree) return undefined;

  const nodeCount = tree.layers.length + 1;
  budget.allocate(nodeCount);
  const nodes = new Map<number, RegionNode>();
  const children = new Map<number, RegionNode[]>();
  const worldByKey = new Map<number, Affine2D>();
  worldByKey.set(tree.root.key, tree.root.worldAffine);
  for (const target of tree.layers) {
    worldByKey.set(target.key, target.worldAffine);
  }
  const addTarget = (
    target: (typeof tree.layers)[number],
    isRoot: boolean,
  ): void => {
    const key = target.key;
    const parentKey = target.parentKey;
    const parentWorld =
      parentKey === null ? undefined : worldByKey.get(parentKey);
    const transform = isRoot
      ? nodeLocalAffine(target.node)
      : parentWorld
        ? concatAffine(invertAffine(parentWorld), target.worldAffine)
        : target.worldAffine;
    const resolvedInstance =
      hasComponent(target.node, 'instance') &&
      target.activeVariant !== undefined;
    const node = resolvedInstance
      ? resolveEffectiveInstanceBody(target.node, target.activeVariant)
      : target.node;
    const nestedInstanceResolutionFailed =
      hasComponent(target.node, 'instance') &&
      target.activeVariant === undefined;
    const regionNode: RegionNode = {
      key: virtualRegionKey(physical.id, key),
      node,
      instanceWrapper: resolvedInstance
        ? resolveInstanceAppearanceWrapper(target.node)
        : undefined,
      outcomeNodeId: isRoot ? physical.id : target.sourceNode.id,
      transform,
      instanceResolutionFailed: nestedInstanceResolutionFailed,
      children: () => children.get(key) ?? [],
    };
    nodes.set(key, regionNode);
    if (parentKey !== null) {
      const siblings = children.get(parentKey) ?? [];
      siblings.push(regionNode);
      children.set(parentKey, siblings);
    }
  };
  addTarget(tree.root, true);
  for (const target of tree.layers) {
    addTarget(target, false);
  }
  return nodes.get(tree.root.key);
}

function isRegionVisible(node: RegionNode): boolean {
  return (
    node.node.components.appearance.visible &&
    (node.instanceWrapper?.components.appearance.visible ?? true)
  );
}

function physicalRegionNode(
  graph: SceneGraphLike,
  options: SerializeSvgOptions,
  node: BaseNode,
  budget: SvgSceneWalkBudget,
): RegionNode {
  // Visibility is inherited, so a hidden physical node owns no export subtree.
  // In particular, do not resolve an instance (or preprocess its overrides)
  // merely to build an adapter that the markup walk will discard.
  if (!node.components.appearance.visible) {
    return {
      key: physicalRegionKey(node.id),
      node,
      outcomeNodeId: node.id,
      transform: nodeLocalAffine(node),
      instanceResolutionFailed: false,
      children: () => [],
    };
  }
  const instance = resolvedInstanceRegionNode(graph, options, node, budget);
  if (instance) return instance;
  let children: readonly RegionNode[] | undefined;
  return {
    key: physicalRegionKey(node.id),
    node,
    outcomeNodeId: node.id,
    transform: nodeLocalAffine(node),
    instanceResolutionFailed: hasComponent(node, 'instance'),
    children: () => {
      if (!children) {
        const childIds = graph.getChildIds(node.id);
        budget.allocate(childIds.length);
        children = childIds
          .map((id) => graph.getNode(id))
          .filter((child): child is BaseNode => child !== undefined)
          .map((child) => physicalRegionNode(graph, options, child, budget));
      }
      return children;
    },
  };
}

function unionBounds(
  left: EffectBounds | undefined,
  right: EffectBounds,
): EffectBounds {
  if (!left) return right;
  return unionGeometryBounds([left, right]) ?? right;
}

function mapBounds(bounds: EffectBounds, matrix: Affine2D): EffectBounds {
  const corners = [
    mapAffinePoint(matrix, { x: bounds.x, y: bounds.y }),
    mapAffinePoint(matrix, { x: bounds.x + bounds.width, y: bounds.y }),
    mapAffinePoint(matrix, {
      x: bounds.x + bounds.width,
      y: bounds.y + bounds.height,
    }),
    mapAffinePoint(matrix, { x: bounds.x, y: bounds.y + bounds.height }),
  ];
  return boundsFromPoints(corners);
}

function ownPaintBounds(
  node: BaseNode,
  textProvider?: TextGeometryProvider,
  occurrence?: TextGeometryOccurrence,
): EffectBounds {
  const t = node.components.transform;
  const strokePad = hasComponent(node, 'strokes')
    ? node.components.strokes.strokes.reduce(
        (largest, stroke) =>
          stroke.visible
            ? Math.max(largest, strokeScalarWidth(stroke.weight))
            : largest,
        0,
      )
    : 0;
  // A full stroke width is conservative for inside/center strokes and exact for
  // the maximum possible outside contribution.
  let bounds: EffectBounds = {
    x: -strokePad,
    y: -strokePad,
    width: t.width + strokePad * 2,
    height: t.height + strokePad * 2,
  };
  if (!hasComponent(node, 'text')) return bounds;

  const lines = textProvider?.getPositionedText(node.id, occurrence) ?? [];
  for (const line of lines) {
    if (
      line.blockStart === undefined ||
      line.height === undefined ||
      !Number.isFinite(line.blockStart) ||
      !Number.isFinite(line.height) ||
      line.height < 0
    ) {
      continue;
    }
    bounds = unionBounds(bounds, {
      x: 0,
      y: line.blockStart,
      width: t.width,
      height: line.height,
    });
  }
  return bounds;
}

/**
 * Emit the complete document scene through a Slice viewport. Slice guides are
 * omitted, while ordinary scene roots and resolved instance projections keep
 * their document hierarchy and paint order.
 */
export function emitRegionScene(
  graph: SceneGraphLike,
  options: SerializeSvgOptions,
  ctx: SerializeContext,
  recordOutcome: (nodeId: string) => void,
  emitNodeParts: EmitNodeParts,
  budget: SvgSceneWalkBudget,
): string {
  // TODO(CRY-89): Apply document mask compositing here once masks are part of
  // the retained scene model; Slice region export must use the same mask
  // semantics as the visible canvas.
  const rootIds = graph.getRootIds();
  budget.allocate(rootIds.length);
  const roots = rootIds
    .map((id) => graph.getNode(id))
    .filter((node): node is BaseNode => node !== undefined)
    .map((node) => physicalRegionNode(graph, options, node, budget));

  const ordered: RegionNode[] = [];
  const childrenByKey = new Map<string, readonly RegionNode[]>();
  const active = new Set<string>();
  const stack: Array<{
    readonly node: RegionNode;
    entered: boolean;
    children: readonly RegionNode[];
    nextChild: number;
  }> = roots
    .map((node) => ({ node, entered: false, children: [], nextChild: 0 }))
    .reverse();
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (!frame.entered) {
      budget.visit();
      if (active.has(frame.node.key)) throw new SvgSceneWalkFailure('cycle');
      active.add(frame.node.key);
      frame.entered = true;
      ordered.push(frame.node);
      frame.children =
        getExportConfig(frame.node.node).framing === 'document-region' ||
        !isRegionVisible(frame.node)
          ? []
          : frame.node.children();
      childrenByKey.set(frame.node.key, frame.children);
      continue;
    }
    if (frame.nextChild < frame.children.length) {
      const child = frame.children[frame.nextChild]!;
      frame.nextChild += 1;
      stack.push({ node: child, entered: false, children: [], nextChild: 0 });
      continue;
    }
    active.delete(frame.node.key);
    stack.pop();
  }

  // Compute every group's source-graphic bounds bottom-up. A parent's filter
  // sees its full descendant result, including transformed child filters and
  // outset strokes; this prevents a node-sized filter box from pre-clipping
  // pixels before the final Slice crop.
  const inputBounds = new Map<string, EffectBounds>();
  const visualBounds = new Map<string, EffectBounds>();
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const current = ordered[index]!;
    let bounds = ownPaintBounds(current.node, ctx.provider, {
      key: current.key,
      node: current.node,
    });
    for (const child of childrenByKey.get(current.key) ?? []) {
      const childBounds = visualBounds.get(child.key);
      if (childBounds) {
        bounds = unionBounds(bounds, mapBounds(childBounds, child.transform));
      }
    }
    inputBounds.set(current.key, bounds);
    visualBounds.set(
      current.key,
      hasComponent(current.node, 'effects')
        ? expandEffectBounds(current.node.components.effects.effects, bounds)
        : bounds,
    );
  }

  const parts = new Map<string, MarkupTreeParts>();
  for (const current of ordered) {
    if (
      getExportConfig(current.node).framing === 'document-region' ||
      !isRegionVisible(current)
    ) {
      parts.set(current.key, { prefix: '', suffix: '', visible: false });
      continue;
    }
    if (current.instanceResolutionFailed) {
      ctx.addDegradation(
        'instance-not-vectorized',
        options.scene
          ? 'instance source could not be resolved for SVG region export'
          : 'component scene context is required for SVG region export',
      );
    }
    const children = childrenByKey.get(current.key) ?? [];
    const body = emitNodeParts(current.node, {
      transform: current.instanceWrapper ? IDENTITY_AFFINE : current.transform,
      childCount: children.length,
      effectBounds: inputBounds.get(current.key)!,
      clipDescendantsOnly: true,
      textOccurrence: { key: current.key, node: current.node },
    });
    const wrapper = current.instanceWrapper
      ? emitNodeParts(current.instanceWrapper, {
          transform: current.transform,
          childCount: 1,
          effectBounds: inputBounds.get(current.key)!,
          clipDescendantsOnly: true,
          textOccurrence: {
            key: current.key,
            node: current.instanceWrapper,
          },
          omitBody: true,
        })
      : undefined;
    parts.set(
      current.key,
      wrapper
        ? {
            visible: wrapper.visible && body.visible,
            prefix: wrapper.prefix + body.prefix,
            suffix: body.suffix + wrapper.suffix,
          }
        : body,
    );
    recordOutcome(current.outcomeNodeId);
  }

  return emitMarkupTree(roots, parts, budget);
}
