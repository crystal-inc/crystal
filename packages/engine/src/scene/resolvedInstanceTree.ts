import {
  concatAffine,
  nodeLocalAffine,
  nodeWorldAffine,
  translateAffine,
  type Affine2D,
} from '../geometry';
import { hasComponent } from '../nodes/guards';
import type { BaseNode, ComponentPropertyDef } from '../nodes/types';
import {
  isChildVisibleInInstance,
  resolveComponentPropertyValue,
} from './componentProperties';
import type { ComponentIndexReader } from './ComponentIndexReader';
import type { ComponentLayerPath } from './componentIdentity';
import type { InstancePropertyOverride } from './componentIdentity';
import type { ResolvedSceneTarget } from './resolveSceneTarget';
import type { SceneGraphLike } from './SceneGraphLike';
import { materializeInstancePropertyOverrides } from './instanceOverrideStorage';
import { nodeSceneTarget, type SceneTarget } from './targets';

type InstanceNode = BaseNode & {
  components: BaseNode['components'] & {
    instance: NonNullable<BaseNode['components']['instance']>;
  };
};

export interface ResolvedClipRegion {
  readonly worldAffine: Affine2D;
  readonly width: number;
  readonly height: number;
}

export interface ResolveInstanceTreeInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly instanceId: string;
  /** Optional pure projection used to resolve a not-yet-committed switch. */
  readonly projection?: {
    readonly rootVariantId?: string;
    readonly overrides?: readonly InstancePropertyOverride[];
  };
}

export interface ResolvedInstanceTree {
  readonly root: ResolvedSceneTarget;
  /** Paint-order, depth-first projection of selectable logical layers. */
  readonly layers: readonly ResolvedSceneTarget[];
}

interface ComponentScope {
  readonly ownerInstance: InstanceNode;
  readonly componentSetId: string;
  readonly variantId: string;
  readonly instanceWorld: Affine2D;
  readonly pathPrefix: ComponentLayerPath;
  readonly visible: boolean;
  readonly clipChain: readonly ResolvedClipRegion[];
}

interface ResolveContext {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootInstance: InstanceNode;
}

function instanceNode(node: BaseNode | undefined): InstanceNode | undefined {
  return node && hasComponent(node, 'instance') ? node : undefined;
}

function projectRootInstance(
  source: InstanceNode,
  projection: ResolveInstanceTreeInput['projection'],
): InstanceNode {
  if (projection === undefined) return source;
  return {
    ...source,
    components: {
      ...source.components,
      instance:
        projection.rootVariantId === undefined
          ? source.components.instance
          : {
              ...source.components.instance,
              variantId: projection.rootVariantId,
            },
      instanceOverrides:
        projection.overrides === undefined
          ? source.components.instanceOverrides
          : { properties: projection.overrides },
    },
  };
}

function effectiveNode(
  context: ResolveContext,
  source: BaseNode,
  layerPath: ComponentLayerPath,
  visible: boolean,
): BaseNode {
  const visibilityResolved =
    source.components.appearance.visible === visible
      ? source
      : {
          ...source,
          components: {
            ...source.components,
            appearance: { ...source.components.appearance, visible },
          },
        };
  return materializeInstancePropertyOverrides(
    visibilityResolved,
    layerPath,
    context.rootInstance.components.instanceOverrides?.properties ?? [],
  );
}

function clipRegion(
  node: BaseNode,
  worldAffine: Affine2D,
): ResolvedClipRegion | undefined {
  return node.components.children?.clipContent
    ? {
        worldAffine,
        width: node.components.transform.width,
        height: node.components.transform.height,
      }
    : undefined;
}

function appendClip(
  chain: readonly ResolvedClipRegion[],
  node: BaseNode,
  worldAffine: Affine2D,
): readonly ResolvedClipRegion[] {
  const clip = clipRegion(node, worldAffine);
  return clip ? [...chain, clip] : chain;
}

function componentDefinitions(
  context: ResolveContext,
  componentSetId: string,
): readonly ComponentPropertyDef[] {
  return (
    context.components.getComponentSet({
      pageId: context.pageId,
      nodeId: componentSetId,
    })?.components.componentPropertyDefs?.definitions ?? []
  );
}

function nestedComponentScope(
  context: ResolveContext,
  ownerInstance: InstanceNode,
  definitions: readonly ComponentPropertyDef[],
  nestedSource: InstanceNode,
): { componentSetId: string; variantId: string } {
  const swapRef = nestedSource.components.componentPropertyRefs?.mainComponent;
  if (swapRef !== undefined) {
    const value = resolveComponentPropertyValue(
      ownerInstance,
      swapRef,
      definitions,
    );
    if (typeof value === 'string') {
      const targetSet = context.components.getComponentSet({
        pageId: context.pageId,
        nodeId: value,
      });
      if (targetSet && hasComponent(targetSet, 'componentSet')) {
        return {
          componentSetId: targetSet.id,
          variantId: targetSet.components.componentSet.defaultVariantId,
        };
      }
    }
  }
  return nestedSource.components.instance;
}

function sourceChain(
  graph: SceneGraphLike,
  variantId: string,
  sourceId: string,
): readonly BaseNode[] | undefined {
  const reversed: BaseNode[] = [];
  const visited = new Set<string>();
  let current = graph.getNode(sourceId);
  while (current) {
    if (visited.has(current.id)) return undefined;
    visited.add(current.id);
    reversed.push(current);
    if (current.id === variantId) return reversed.reverse();
    current = current.parentId ? graph.getNode(current.parentId) : undefined;
  }
  return undefined;
}

function layerTarget(
  instanceId: string,
  layerPath: ComponentLayerPath,
): SceneTarget {
  return { kind: 'instance-layer', instanceId, layerPath };
}

function parentTarget(
  instanceId: string,
  layerPath: ComponentLayerPath,
): SceneTarget {
  return layerPath.length === 1
    ? nodeSceneTarget(instanceId)
    : layerTarget(instanceId, layerPath.slice(0, -1));
}

function resolvedLayer(
  context: ResolveContext,
  source: BaseNode,
  node: BaseNode,
  layerPath: ComponentLayerPath,
  worldAffine: Affine2D,
  clipChain: readonly ResolvedClipRegion[],
): ResolvedSceneTarget {
  return {
    target: layerTarget(context.rootInstance.id, layerPath),
    node,
    sourceNode: source,
    rootInstance: context.rootInstance,
    layerPath,
    parentTarget: parentTarget(context.rootInstance.id, layerPath),
    worldAffine,
    clipChain,
  };
}

function variantNode(
  context: ResolveContext,
  scope: ComponentScope,
): BaseNode | undefined {
  return context.components.getVariant({
    pageId: context.pageId,
    componentSetId: scope.componentSetId,
    variantId: scope.variantId,
  });
}

function variantWorld(instanceWorld: Affine2D, variant: BaseNode): Affine2D {
  return concatAffine(
    concatAffine(
      instanceWorld,
      translateAffine(
        -variant.components.transform.x,
        -variant.components.transform.y,
      ),
    ),
    nodeLocalAffine(variant),
  );
}

function findLongestLayerPrefix(
  context: ResolveContext,
  scope: ComponentScope,
  remaining: ComponentLayerPath,
): { readonly source: BaseNode; readonly consumed: number } | undefined {
  for (let length = remaining.length; length > 0; length--) {
    const source = context.components.getVariantLayer({
      pageId: context.pageId,
      componentSetId: scope.componentSetId,
      variantId: scope.variantId,
      layerPath: remaining.slice(0, length),
    });
    if (source) return { source, consumed: length };
  }
  return undefined;
}

/** Resolve one instance-layer path in time proportional to its nesting depth. */
export function resolveInstanceLayer(
  input: ResolveInstanceTreeInput & { readonly layerPath: ComponentLayerPath },
): ResolvedSceneTarget | undefined {
  if (input.layerPath.length === 0) return undefined;
  const sourceRoot = instanceNode(input.graph.getNode(input.instanceId));
  if (!sourceRoot) return undefined;
  const rootInstance = projectRootInstance(sourceRoot, input.projection);
  const context: ResolveContext = { ...input, rootInstance };
  const effectiveRoot = materializeInstancePropertyOverrides(
    rootInstance,
    [],
    rootInstance.components.instanceOverrides?.properties ?? [],
  );
  let scope: ComponentScope = {
    ownerInstance: instanceNode(effectiveRoot)!,
    componentSetId: rootInstance.components.instance.componentSetId,
    variantId: rootInstance.components.instance.variantId,
    instanceWorld: nodeWorldAffine(input.graph, rootInstance.id),
    pathPrefix: [],
    visible: effectiveRoot.components.appearance.visible,
    clipChain: [],
  };
  let remaining = input.layerPath;
  const activeVariants = new Set<string>();

  while (remaining.length > 0) {
    const cycleKey = `${scope.componentSetId}:${scope.variantId}`;
    if (activeVariants.has(cycleKey)) return undefined;
    activeVariants.add(cycleKey);

    const variant = variantNode(context, scope);
    if (!variant) return undefined;
    const found = findLongestLayerPrefix(context, scope, remaining);
    if (!found) return undefined;
    const chain = sourceChain(input.graph, variant.id, found.source.id);
    if (!chain) return undefined;

    const definitions = componentDefinitions(context, scope.componentSetId);
    const completePath = [
      ...scope.pathPrefix,
      ...remaining.slice(0, found.consumed),
    ];
    const traversedPath = [...scope.pathPrefix];
    let world = concatAffine(
      scope.instanceWorld,
      translateAffine(
        -variant.components.transform.x,
        -variant.components.transform.y,
      ),
    );
    let visible = scope.visible;
    let clips = scope.clipChain;
    let targetNode: BaseNode | undefined;
    for (const source of chain) {
      const logicalId = source.components.componentLayer?.id;
      if (source.id !== variant.id && logicalId !== undefined) {
        traversedPath.push(logicalId);
      }
      const sourcePath =
        source.id === variant.id ? scope.pathPrefix : traversedPath;
      const propertyVisible =
        visible &&
        (source.id === variant.id
          ? source.components.appearance.visible
          : isChildVisibleInInstance(source, scope.ownerInstance, definitions));
      const effective = effectiveNode(
        context,
        source,
        sourcePath,
        propertyVisible,
      );
      world = concatAffine(world, nodeLocalAffine(effective));
      visible = effective.components.appearance.visible;
      if (source.id === found.source.id) targetNode = effective;
      if (source.id !== found.source.id) {
        clips = appendClip(clips, effective, world);
      }
    }
    if (targetNode === undefined) return undefined;

    const result = resolvedLayer(
      context,
      found.source,
      targetNode,
      completePath,
      world,
      clips,
    );
    remaining = remaining.slice(found.consumed);
    if (remaining.length === 0) return result;

    const nested = instanceNode(result.node);
    if (!nested) return undefined;
    const nestedSource = nestedComponentScope(
      context,
      scope.ownerInstance,
      definitions,
      nested,
    );
    scope = {
      ownerInstance: nested,
      componentSetId: nestedSource.componentSetId,
      variantId: nestedSource.variantId,
      instanceWorld: world,
      pathPrefix: completePath,
      visible,
      clipChain: appendClip(clips, found.source, world),
    };
  }
  return undefined;
}

function walkPhysicalChildren(
  context: ResolveContext,
  scope: ComponentScope,
  parentId: string,
  parentPath: ComponentLayerPath,
  parentWorld: Affine2D,
  parentVisible: boolean,
  parentClips: readonly ResolvedClipRegion[],
  layers: ResolvedSceneTarget[],
  activeVariants: ReadonlySet<string>,
): void {
  const definitions = componentDefinitions(context, scope.componentSetId);
  for (const childId of context.graph.getChildIds(parentId)) {
    const source = context.graph.getNode(childId);
    const logicalId = source?.components.componentLayer?.id;
    if (!source || logicalId === undefined) continue;

    const layerPath = [...parentPath, logicalId];
    const propertyVisible =
      parentVisible &&
      isChildVisibleInInstance(source, scope.ownerInstance, definitions);
    const node = effectiveNode(context, source, layerPath, propertyVisible);
    const world = concatAffine(parentWorld, nodeLocalAffine(node));
    const resolved = resolvedLayer(
      context,
      source,
      node,
      layerPath,
      world,
      parentClips,
    );
    layers.push(resolved);

    const effectiveVisible = resolved.node.components.appearance.visible;
    const childClips = appendClip(parentClips, resolved.node, world);
    const nested = instanceNode(resolved.node);
    if (nested) {
      const nestedSource = nestedComponentScope(
        context,
        scope.ownerInstance,
        definitions,
        nested,
      );
      walkComponentScope(
        context,
        {
          ownerInstance: nested,
          componentSetId: nestedSource.componentSetId,
          variantId: nestedSource.variantId,
          instanceWorld: world,
          pathPrefix: layerPath,
          visible: effectiveVisible,
          clipChain: childClips,
        },
        layers,
        activeVariants,
      );
      continue;
    }

    walkPhysicalChildren(
      context,
      scope,
      source.id,
      layerPath,
      world,
      effectiveVisible,
      childClips,
      layers,
      activeVariants,
    );
  }
}

function walkComponentScope(
  context: ResolveContext,
  scope: ComponentScope,
  layers: ResolvedSceneTarget[],
  activeVariants: ReadonlySet<string>,
): void {
  const cycleKey = `${scope.componentSetId}:${scope.variantId}`;
  if (activeVariants.has(cycleKey)) return;
  const variant = variantNode(context, scope);
  if (!variant) return;
  const nextActive = new Set(activeVariants);
  nextActive.add(cycleKey);
  const world = variantWorld(scope.instanceWorld, variant);
  const effectiveVariant = effectiveNode(
    context,
    variant,
    scope.pathPrefix,
    scope.visible && variant.components.appearance.visible,
  );
  const visible = effectiveVariant.components.appearance.visible;
  const clips = appendClip(scope.clipChain, effectiveVariant, world);
  walkPhysicalChildren(
    context,
    scope,
    variant.id,
    scope.pathPrefix,
    world,
    visible,
    clips,
    layers,
    nextActive,
  );
}

/** Build only the requested instance subtree; virtual nodes stay out of SceneGraph. */
export function resolveInstanceTree(
  input: ResolveInstanceTreeInput,
): ResolvedInstanceTree | undefined {
  const sourceRoot = instanceNode(input.graph.getNode(input.instanceId));
  if (!sourceRoot) return undefined;
  const rootInstance = projectRootInstance(sourceRoot, input.projection);
  const rootWorld = nodeWorldAffine(input.graph, rootInstance.id);
  const effectiveRoot = materializeInstancePropertyOverrides(
    rootInstance,
    [],
    rootInstance.components.instanceOverrides?.properties ?? [],
  );
  const root: ResolvedSceneTarget = {
    target: nodeSceneTarget(rootInstance.id),
    node: effectiveRoot,
    sourceNode: sourceRoot,
    rootInstance,
    layerPath: [],
    parentTarget:
      rootInstance.parentId === null
        ? null
        : nodeSceneTarget(rootInstance.parentId),
    worldAffine: rootWorld,
    clipChain: [],
  };
  const context: ResolveContext = { ...input, rootInstance };
  const layers: ResolvedSceneTarget[] = [];
  walkComponentScope(
    context,
    {
      ownerInstance: instanceNode(effectiveRoot)!,
      componentSetId: rootInstance.components.instance.componentSetId,
      variantId: rootInstance.components.instance.variantId,
      instanceWorld: rootWorld,
      pathPrefix: [],
      visible: effectiveRoot.components.appearance.visible,
      clipChain: [],
    },
    layers,
    new Set(),
  );
  return { root, layers };
}
