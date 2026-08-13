import { strokeScalarWidth } from '@repo/paint';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { resolveInstanceTree, sceneTargetKey } from '../scene';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getExportConfig } from '../nodes/typeConfig';
import {
  concatAffine,
  invertAffine,
  mapAffinePoint,
  nodeLocalAffine,
  type Affine2D,
} from '../geometry/affine';
import type { SerializeSvgOptions } from './types';
import type { SerializeContext } from './context';
import {
  emitMarkupTree,
  type MarkupTreeNode,
  type MarkupTreeParts,
} from './emitMarkupTree';
import {
  expandEffectBounds,
  type EffectBounds,
} from './emitEffects';

interface RegionNode extends MarkupTreeNode<BaseNode> {
  readonly outcomeNodeId: string;
  readonly transform: Affine2D;
  readonly instanceResolutionFailed: boolean;
  readonly children: () => readonly RegionNode[];
}

export interface RegionNodeOverrides {
  readonly transform: Affine2D;
  readonly childCount: number;
  readonly effectBounds: EffectBounds;
}

type EmitNodeParts = (
  node: BaseNode,
  overrides: RegionNodeOverrides,
) => MarkupTreeParts;

function effectiveInstanceBody(
  resolved: BaseNode,
  variant: BaseNode | undefined,
): BaseNode {
  if (!variant) return resolved;
  const components = {
    ...variant.components,
    ...resolved.components,
    transform: resolved.components.transform,
    appearance: resolved.components.appearance,
    children: variant.components.children,
    cornerRadius: variant.components.cornerRadius,
    cornerSmoothing: variant.components.cornerSmoothing,
  };
  for (const key of ['fills', 'strokes', 'effects'] as const) {
    if (resolved.components[key] === undefined) {
      components[key] = variant.components[key] as never;
    }
  }
  return { ...resolved, components };
}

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
): RegionNode | undefined {
  const scene = options.scene;
  if (!scene || !hasComponent(physical, 'instance')) return undefined;
  // The resolver can still produce the physical root when its source lookup
  // misses. That is not a vectorized instance: without an active variant its
  // visual subtree would disappear while looking successful in the report.
  if (!instanceVariant(options, physical)) return undefined;
  const tree = resolveInstanceTree({
    pageId: scene.pageId,
    graph,
    components: scene.components,
    instanceId: physical.id,
  });
  if (!tree) return undefined;

  const targets = [tree.root, ...tree.layers];
  const nodes = new Map<string, RegionNode>();
  const children = new Map<string, RegionNode[]>();
  const worldByKey = new Map<string, Affine2D>();
  for (const target of targets) {
    worldByKey.set(sceneTargetKey(target.target), target.worldAffine);
  }
  for (const target of targets) {
    const key = sceneTargetKey(target.target);
    const parentKey = target.parentTarget
      ? sceneTargetKey(target.parentTarget)
      : null;
    const parentWorld = parentKey ? worldByKey.get(parentKey) : undefined;
    const transform =
      target === tree.root
        ? nodeLocalAffine(target.node)
        : parentWorld
          ? concatAffine(invertAffine(parentWorld), target.worldAffine)
          : target.worldAffine;
    const node = hasComponent(target.node, 'instance')
      ? effectiveInstanceBody(
          target.node,
          instanceVariant(options, target.node),
        )
      : target.node;
    const nestedInstanceResolutionFailed =
      hasComponent(target.node, 'instance') &&
      instanceVariant(options, target.node) === undefined;
    const regionNode: RegionNode = {
      key: `${physical.id}:${key}`,
      node,
      outcomeNodeId: target === tree.root ? physical.id : target.sourceNode.id,
      transform,
      instanceResolutionFailed: nestedInstanceResolutionFailed,
      children: () => children.get(key) ?? [],
    };
    nodes.set(key, regionNode);
    if (parentKey) {
      const siblings = children.get(parentKey) ?? [];
      siblings.push(regionNode);
      children.set(parentKey, siblings);
    }
  }
  return nodes.get(sceneTargetKey(tree.root.target));
}

function physicalRegionNode(
  graph: SceneGraphLike,
  options: SerializeSvgOptions,
  node: BaseNode,
): RegionNode {
  const instance = resolvedInstanceRegionNode(graph, options, node);
  if (instance) return instance;
  let children: readonly RegionNode[] | undefined;
  return {
    key: node.id,
    node,
    outcomeNodeId: node.id,
    transform: nodeLocalAffine(node),
    instanceResolutionFailed: hasComponent(node, 'instance'),
    children: () => {
      children ??= graph
        .getChildIds(node.id)
        .map((id) => graph.getNode(id))
        .filter((child): child is BaseNode => child !== undefined)
        .map((child) => physicalRegionNode(graph, options, child));
      return children;
    },
  };
}

function unionBounds(
  left: EffectBounds | undefined,
  right: EffectBounds,
): EffectBounds {
  if (!left) return right;
  const minX = Math.min(left.x, right.x);
  const minY = Math.min(left.y, right.y);
  const maxX = Math.max(left.x + left.width, right.x + right.width);
  const maxY = Math.max(left.y + left.height, right.y + right.height);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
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
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function ownPaintBounds(node: BaseNode): EffectBounds {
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
  return {
    x: -strokePad,
    y: -strokePad,
    width: t.width + strokePad * 2,
    height: t.height + strokePad * 2,
  };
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
): string {
  const roots = graph
    .getRootIds()
    .map((id) => graph.getNode(id))
    .filter((node): node is BaseNode => node !== undefined)
    .map((node) => physicalRegionNode(graph, options, node));

  const ordered: RegionNode[] = [];
  const childrenByKey = new Map<string, readonly RegionNode[]>();
  const stack = [...roots].reverse();
  while (stack.length > 0) {
    const current = stack.pop()!;
    ordered.push(current);
    const children =
      getExportConfig(current.node).framing === 'document-region' ||
      !current.node.components.appearance.visible
        ? []
        : current.children();
    childrenByKey.set(current.key, children);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]!);
    }
  }

  // Compute every group's source-graphic bounds bottom-up. A parent's filter
  // sees its full descendant result, including transformed child filters and
  // outset strokes; this prevents a node-sized filter box from pre-clipping
  // pixels before the final Slice crop.
  const inputBounds = new Map<string, EffectBounds>();
  const visualBounds = new Map<string, EffectBounds>();
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const current = ordered[index]!;
    let bounds = ownPaintBounds(current.node);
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
      !current.node.components.appearance.visible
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
    parts.set(
      current.key,
      emitNodeParts(current.node, {
        transform: current.transform,
        childCount: children.length,
        effectBounds: inputBounds.get(current.key)!,
      }),
    );
    recordOutcome(current.outcomeNodeId);
  }

  return emitMarkupTree(roots, parts);
}
