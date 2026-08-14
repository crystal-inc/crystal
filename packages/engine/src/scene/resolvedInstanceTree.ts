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
import type {
  ComponentIndexReader,
  ComponentSourceScene,
  ResolvedComponentSet,
} from './ComponentIndexReader';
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
  readonly projection?: InstanceTreeProjection;
}

/** Pure not-yet-committed state shared by target and tree resolution. */
export interface InstanceTreeProjection {
  readonly rootComponentSetId?: string;
  readonly rootVariantId?: string;
  readonly overrides?: readonly InstancePropertyOverride[];
}

export interface ResolvedInstanceTree {
  readonly root: ResolvedSceneTarget;
  /** Paint-order, depth-first projection of selectable logical layers. */
  readonly layers: readonly ResolvedSceneTarget[];
}

interface ComponentScope {
  readonly ownerInstance: InstanceNode;
  readonly source: ResolvedComponentSet;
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

export function projectInstanceRoot(
  source: InstanceNode,
  projection: InstanceTreeProjection | undefined,
): InstanceNode {
  if (projection === undefined) return source;
  return {
    ...source,
    components: {
      ...source.components,
      instance:
        projection.rootComponentSetId === undefined &&
        projection.rootVariantId === undefined
          ? source.components.instance
          : {
              ...source.components.instance,
              ...(projection.rootComponentSetId === undefined
                ? {}
                : { componentSetId: projection.rootComponentSetId }),
              ...(projection.rootVariantId === undefined
                ? {}
                : { variantId: projection.rootVariantId }),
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
  referencePageId: string,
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
  const overrides =
    context.rootInstance.components.instanceOverrides?.properties ?? [];
  const propertyEffective = materializeInstancePropertyOverrides(
    visibilityResolved,
    layerPath,
    overrides,
  );
  const nested = instanceNode(propertyEffective);
  if (nested === undefined) return propertyEffective;
  const inherited = resolveEffectiveInstanceRoot({
    pageId: referencePageId,
    components: context.components,
    rootInstance: nested,
  }).node;
  return materializeInstancePropertyOverrides(inherited, layerPath, overrides);
}

export interface ResolveEffectiveInstanceRootInput {
  readonly pageId: string;
  readonly components: ComponentIndexReader;
  readonly rootInstance: InstanceNode;
}

export interface EffectiveInstanceRoot {
  readonly node: InstanceNode;
  readonly source: ResolvedComponentSet | undefined;
}

/** Resolve source-owned root fields, then layer canonical explicit overrides. */
export function resolveEffectiveInstanceRoot(
  input: ResolveEffectiveInstanceRootInput,
): EffectiveInstanceRoot {
  const source = input.components.resolveComponentSet({
    pageId: input.pageId,
    nodeId: input.rootInstance.components.instance.componentSetId,
  });
  const variant =
    source === undefined
      ? undefined
      : input.components.getVariant({
          pageId: source.address.pageId,
          componentSetId: source.address.nodeId,
          variantId: input.rootInstance.components.instance.variantId,
        });
  const inherited =
    source === undefined || variant === undefined
      ? input.rootInstance
      : {
          ...input.rootInstance,
          name: source.node.name,
          components: {
            ...input.rootInstance.components,
            transform: {
              ...input.rootInstance.components.transform,
              width: variant.components.transform.width,
              height: variant.components.transform.height,
            },
          },
        };
  return {
    source,
    node: materializeInstancePropertyOverrides(
      inherited,
      [],
      input.rootInstance.components.instanceOverrides?.properties ?? [],
    ) as InstanceNode,
  };
}

export function effectiveInstanceRootWorldAffine(
  graph: SceneGraphLike,
  root: InstanceNode,
): Affine2D {
  const local = nodeLocalAffine(root);
  return root.parentId === null
    ? local
    : concatAffine(nodeWorldAffine(graph, root.parentId), local);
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
  scope: ComponentScope,
): readonly ComponentPropertyDef[] {
  return scope.source.node.components.componentPropertyDefs?.definitions ?? [];
}

function nestedComponentScope(
  context: ResolveContext,
  sourcePageId: string,
  ownerInstance: InstanceNode,
  definitions: readonly ComponentPropertyDef[],
  nestedSource: InstanceNode,
): { source: ResolvedComponentSet; variantId: string } | undefined {
  const swapRef = nestedSource.components.componentPropertyRefs?.mainComponent;
  if (swapRef !== undefined) {
    const value = resolveComponentPropertyValue(
      ownerInstance,
      swapRef,
      definitions,
    );
    if (typeof value === 'string') {
      const targetSet = context.components.resolveComponentSet({
        pageId: sourcePageId,
        nodeId: value,
      });
      if (targetSet && hasComponent(targetSet.node, 'componentSet')) {
        return {
          source: targetSet,
          variantId: targetSet.node.components.componentSet.defaultVariantId,
        };
      }
    }
  }
  const component = nestedSource.components.instance;
  const source = context.components.resolveComponentSet({
    pageId: sourcePageId,
    nodeId: component.componentSetId,
  });
  return source === undefined
    ? undefined
    : { source, variantId: component.variantId };
}

function sourceChain(
  scene: ComponentSourceScene,
  variantId: string,
  sourceId: string,
): readonly BaseNode[] | undefined {
  const reversed: BaseNode[] = [];
  const visited = new Set<string>();
  let current = scene.getNode(sourceId);
  while (current) {
    if (visited.has(current.id)) return undefined;
    visited.add(current.id);
    reversed.push(current);
    if (current.id === variantId) return reversed.reverse();
    current = current.parentId ? scene.getNode(current.parentId) : undefined;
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
    pageId: scope.source.address.pageId,
    componentSetId: scope.source.address.nodeId,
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
      pageId: scope.source.address.pageId,
      componentSetId: scope.source.address.nodeId,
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
  const rootInstance = projectInstanceRoot(sourceRoot, input.projection);
  const context: ResolveContext = { ...input, rootInstance };
  const { source, node: effectiveRoot } = resolveEffectiveInstanceRoot({
    pageId: context.pageId,
    components: context.components,
    rootInstance,
  });
  if (source === undefined) return undefined;
  let scope: ComponentScope = {
    ownerInstance: instanceNode(effectiveRoot)!,
    source,
    variantId: rootInstance.components.instance.variantId,
    instanceWorld: effectiveInstanceRootWorldAffine(input.graph, effectiveRoot),
    pathPrefix: [],
    visible: effectiveRoot.components.appearance.visible,
    clipChain: [],
  };
  let remaining = input.layerPath;
  const activeVariants = new Set<string>();

  while (remaining.length > 0) {
    const cycleKey = `${scope.source.address.pageId}:${scope.source.address.nodeId}:${scope.variantId}`;
    if (activeVariants.has(cycleKey)) return undefined;
    activeVariants.add(cycleKey);

    const variant = variantNode(context, scope);
    if (!variant) return undefined;
    const found = findLongestLayerPrefix(context, scope, remaining);
    if (!found) return undefined;
    const chain = sourceChain(scope.source.scene, variant.id, found.source.id);
    if (!chain) return undefined;

    const definitions = componentDefinitions(scope);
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
        scope.source.address.pageId,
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
      scope.source.address.pageId,
      scope.ownerInstance,
      definitions,
      nested,
    );
    if (nestedSource === undefined) return undefined;
    scope = {
      ownerInstance: nested,
      source: nestedSource.source,
      variantId: nestedSource.variantId,
      instanceWorld: world,
      pathPrefix: completePath,
      visible,
      clipChain: appendClip(clips, found.source, world),
    };
  }
  return undefined;
}

interface InstanceTreeWalkControl {
  /** Charge one unit of physical or virtual traversal work. May throw. */
  visit(): void;
  /** Observe malformed active-path reuse. May throw to reject the projection. */
  cycle(): void;
}

interface PhysicalChildrenFrame {
  readonly kind: 'children';
  readonly scope: ComponentScope;
  readonly parentPath: ComponentLayerPath;
  readonly parentWorld: Affine2D;
  readonly parentVisible: boolean;
  readonly parentClips: readonly ResolvedClipRegion[];
  readonly children: readonly BaseNode[];
  nextChild: number;
}

type InstanceTreeFrame =
  | { readonly kind: 'scope'; readonly scope: ComponentScope }
  | PhysicalChildrenFrame
  | { readonly kind: 'leave-physical'; readonly key: string }
  | {
      readonly kind: 'leave-variant';
      readonly variantKey: string;
      readonly physicalKey: string;
    };

function physicalSourceKey(scope: ComponentScope, nodeId: string): string {
  return JSON.stringify([
    scope.source.address.pageId,
    scope.source.address.nodeId,
    nodeId,
  ]);
}

/** Iteratively expand physical component layers and nested virtual instances. */
function walkComponentScopes(
  context: ResolveContext,
  initialScope: ComponentScope,
  layers: ResolvedSceneTarget[],
  control?: InstanceTreeWalkControl,
): void {
  const activeVariants = new Set<string>();
  const activePhysical = new Set<string>();
  const stack: InstanceTreeFrame[] = [{ kind: 'scope', scope: initialScope }];

  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.kind === 'leave-physical') {
      activePhysical.delete(frame.key);
      stack.pop();
      continue;
    }
    if (frame.kind === 'leave-variant') {
      activePhysical.delete(frame.physicalKey);
      activeVariants.delete(frame.variantKey);
      stack.pop();
      continue;
    }
    if (frame.kind === 'scope') {
      stack.pop();
      const scope = frame.scope;
      const variantKey = `${scope.source.address.pageId}:${scope.source.address.nodeId}:${scope.variantId}`;
      if (activeVariants.has(variantKey)) {
        control?.cycle();
        continue;
      }
      const variant = variantNode(context, scope);
      if (!variant) continue;
      control?.visit();
      const physicalKey = physicalSourceKey(scope, variant.id);
      if (activePhysical.has(physicalKey)) {
        control?.cycle();
        continue;
      }
      activeVariants.add(variantKey);
      activePhysical.add(physicalKey);
      const world = variantWorld(scope.instanceWorld, variant);
      const effectiveVariant = effectiveNode(
        context,
        scope.source.address.pageId,
        variant,
        scope.pathPrefix,
        scope.visible && variant.components.appearance.visible,
      );
      const visible = effectiveVariant.components.appearance.visible;
      const clips = appendClip(scope.clipChain, effectiveVariant, world);
      stack.push({ kind: 'leave-variant', variantKey, physicalKey });
      stack.push({
        kind: 'children',
        scope,
        parentPath: scope.pathPrefix,
        parentWorld: world,
        parentVisible: visible,
        parentClips: clips,
        children: scope.source.scene.getChildren(variant.id),
        nextChild: 0,
      });
      continue;
    }

    if (frame.nextChild >= frame.children.length) {
      stack.pop();
      continue;
    }
    const source = frame.children[frame.nextChild]!;
    frame.nextChild += 1;
    control?.visit();
    const logicalId = source.components.componentLayer?.id;
    if (logicalId === undefined) continue;
    const sourceKey = physicalSourceKey(frame.scope, source.id);
    if (activePhysical.has(sourceKey)) {
      control?.cycle();
      continue;
    }

    const definitions = componentDefinitions(frame.scope);
    const layerPath = [...frame.parentPath, logicalId];
    const propertyVisible =
      frame.parentVisible &&
      isChildVisibleInInstance(source, frame.scope.ownerInstance, definitions);
    const node = effectiveNode(
      context,
      frame.scope.source.address.pageId,
      source,
      layerPath,
      propertyVisible,
    );
    const world = concatAffine(frame.parentWorld, nodeLocalAffine(node));
    const resolved = resolvedLayer(
      context,
      source,
      node,
      layerPath,
      world,
      frame.parentClips,
    );
    layers.push(resolved);

    const effectiveVisible = resolved.node.components.appearance.visible;
    const childClips = appendClip(frame.parentClips, resolved.node, world);
    const nested = instanceNode(resolved.node);
    if (nested) {
      const nestedSource = nestedComponentScope(
        context,
        frame.scope.source.address.pageId,
        frame.scope.ownerInstance,
        definitions,
        nested,
      );
      if (nestedSource !== undefined) {
        stack.push({
          kind: 'scope',
          scope: {
            ownerInstance: nested,
            source: nestedSource.source,
            variantId: nestedSource.variantId,
            instanceWorld: world,
            pathPrefix: layerPath,
            visible: effectiveVisible,
            clipChain: childClips,
          },
        });
      }
      continue;
    }

    activePhysical.add(sourceKey);
    stack.push({ kind: 'leave-physical', key: sourceKey });
    stack.push({
      kind: 'children',
      scope: frame.scope,
      parentPath: layerPath,
      parentWorld: world,
      parentVisible: effectiveVisible,
      parentClips: childClips,
      children: frame.scope.source.scene.getChildren(source.id),
      nextChild: 0,
    });
  }
}

/** Build only the requested instance subtree; virtual nodes stay out of SceneGraph. */
function resolveInstanceTreeInternal(
  input: ResolveInstanceTreeInput,
  control?: InstanceTreeWalkControl,
): ResolvedInstanceTree | undefined {
  const sourceRoot = instanceNode(input.graph.getNode(input.instanceId));
  if (!sourceRoot) return undefined;
  const rootInstance = projectInstanceRoot(sourceRoot, input.projection);
  const context: ResolveContext = { ...input, rootInstance };
  const { source, node: effectiveRoot } = resolveEffectiveInstanceRoot({
    pageId: context.pageId,
    components: context.components,
    rootInstance,
  });
  const rootWorld = effectiveInstanceRootWorldAffine(
    input.graph,
    effectiveRoot,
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
  const layers: ResolvedSceneTarget[] = [];
  if (source !== undefined) {
    walkComponentScopes(
      context,
      {
        ownerInstance: instanceNode(effectiveRoot)!,
        source,
        variantId: rootInstance.components.instance.variantId,
        instanceWorld: rootWorld,
        pathPrefix: [],
        visible: effectiveRoot.components.appearance.visible,
        clipChain: [],
      },
      layers,
      control,
    );
  }
  return { root, layers };
}

/** Build the requested instance subtree for ordinary interactive consumers. */
export function resolveInstanceTree(
  input: ResolveInstanceTreeInput,
): ResolvedInstanceTree | undefined {
  return resolveInstanceTreeInternal(input);
}

/** SVG-export adapter: same projection with one caller-owned traversal guard. */
export function resolveInstanceTreeWithWalkControl(
  input: ResolveInstanceTreeInput,
  control: InstanceTreeWalkControl,
): ResolvedInstanceTree | undefined {
  return resolveInstanceTreeInternal(input, control);
}
