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
  resolveTextOverride,
} from './componentProperties';
import type {
  ComponentIndexReader,
  ComponentSourceScene,
  ResolvedComponentSet,
} from './ComponentIndexReader';
import type {
  ComponentLayerId,
  ComponentLayerPath,
  InstancePropertyOverride,
} from './componentIdentity';
import type { ResolvedSceneTarget } from './resolveSceneTarget';
import type { SceneGraphLike } from './SceneGraphLike';
import { materializeInstancePropertyOverrides } from './instanceOverrideStorage';
import { materializePropertyOverrideOnNode } from '../nodes/propertySchema/accessors';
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

interface ComponentScopeBase {
  readonly ownerInstance: InstanceNode;
  readonly source: ResolvedComponentSet;
  readonly variantId: string;
  readonly instanceWorld: Affine2D;
  readonly visible: boolean;
}

interface ComponentScope extends ComponentScopeBase {
  readonly pathPrefix: ComponentLayerPath;
  readonly clipChain: readonly ResolvedClipRegion[];
}

interface OverridePathNode {
  readonly direct: InstancePropertyOverride[];
  readonly children: Map<string, OverridePathNode>;
}

interface PersistentLayerPath {
  readonly kind: 'persistent-layer-path';
  readonly key: number;
  readonly parent: PersistentLayerPath | null;
  readonly segment: ComponentLayerId | null;
  readonly length: number;
  readonly overrides: OverridePathNode | undefined;
}

interface PersistentClipChain {
  readonly parent: PersistentClipChain | null;
  readonly clip: ResolvedClipRegion;
  readonly length: number;
}

interface WalkComponentScope extends ComponentScopeBase {
  readonly pathPrefix: PersistentLayerPath;
  readonly clipChain: PersistentClipChain | null;
}

interface ResolveContext {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootInstance: InstanceNode;
  readonly overridePaths: OverridePathNode;
}

function indexOverridePaths(
  overrides: readonly InstancePropertyOverride[],
  control?: InstanceTreeWalkControl,
): OverridePathNode {
  // Reject a known-wide record set before allocating even the trie root. Each
  // record and path segment is then charged to the same budget as physical and
  // virtual scene expansion, so preprocessing cannot escape the walk ceiling.
  control?.preflight(1 + overrides.length);
  control?.allocate(1);
  const root: OverridePathNode = { direct: [], children: new Map() };
  for (const override of overrides) {
    control?.preflight(2 + override.layerPath.length);
    control?.allocate(1);
    let current = root;
    for (const segment of override.layerPath) {
      control?.allocate(1);
      let child = current.children.get(segment);
      if (!child) {
        control?.allocate(1);
        child = { direct: [], children: new Map() };
        current.children.set(segment, child);
      }
      current = child;
    }
    control?.allocate(1);
    current.direct.push(override);
  }
  return root;
}

function resolveContext(
  input: ResolveInstanceTreeInput,
  rootInstance: InstanceNode,
  control?: InstanceTreeWalkControl,
): ResolveContext {
  return {
    ...input,
    rootInstance,
    overridePaths: indexOverridePaths(
      rootInstance.components.instanceOverrides?.properties ?? [],
      control,
    ),
  };
}

function rootPersistentPath(context: ResolveContext): PersistentLayerPath {
  return {
    kind: 'persistent-layer-path',
    key: 0,
    parent: null,
    segment: null,
    length: 0,
    overrides: context.overridePaths,
  };
}

function appendPersistentPath(
  parent: PersistentLayerPath,
  segment: ComponentLayerId,
  key: number,
): PersistentLayerPath {
  return {
    kind: 'persistent-layer-path',
    key,
    parent,
    segment,
    length: parent.length + 1,
    overrides: parent.overrides?.children.get(segment),
  };
}

function materializePersistentPath(
  path: PersistentLayerPath,
): ComponentLayerPath {
  const result = new Array<ComponentLayerId>(path.length);
  let current: PersistentLayerPath | null = path;
  for (let index = path.length - 1; index >= 0; index -= 1) {
    result[index] = current!.segment!;
    current = current!.parent;
  }
  return result;
}

function appendPersistentClip(
  chain: PersistentClipChain | null,
  node: BaseNode,
  worldAffine: Affine2D,
): PersistentClipChain | null {
  const clip = clipRegion(node, worldAffine);
  return clip
    ? { parent: chain, clip, length: (chain?.length ?? 0) + 1 }
    : chain;
}

function materializePersistentClips(
  chain: PersistentClipChain | null,
): readonly ResolvedClipRegion[] {
  if (!chain) return [];
  const result = new Array<ResolvedClipRegion>(chain.length);
  let current: PersistentClipChain | null = chain;
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    result[index] = current!.clip;
    current = current!.parent;
  }
  return result;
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
  layerPath: ComponentLayerPath | PersistentLayerPath,
  visible: boolean,
  componentText: string | null = null,
): BaseNode {
  // Component TEXT is occurrence-owned just like component visibility. Apply
  // it before normalized layer overrides so an explicit text-field override at
  // this path retains the canonical last-writer precedence.
  const componentEffective =
    componentText === null
      ? source
      : materializePropertyOverrideOnNode(
          source,
          { kind: 'text-field', field: 'content' },
          { kind: 'value', value: componentText },
        );
  const visibilityResolved =
    componentEffective.components.appearance.visible === visible
      ? componentEffective
      : {
          ...componentEffective,
          components: {
            ...componentEffective.components,
            appearance: {
              ...componentEffective.components.appearance,
              visible,
            },
          },
        };
  const overrides =
    context.rootInstance.components.instanceOverrides?.properties ?? [];
  const materialize = (node: BaseNode): BaseNode => {
    if (!('kind' in layerPath)) {
      return materializeInstancePropertyOverrides(node, layerPath, overrides);
    }
    let effective = node;
    for (const override of layerPath.overrides?.direct ?? []) {
      effective = materializePropertyOverrideOnNode(
        effective,
        override.property,
        override.value,
      );
    }
    return effective;
  };
  const propertyEffective = materialize(visibilityResolved);
  const nested = instanceNode(propertyEffective);
  if (nested === undefined) return propertyEffective;
  const inherited = resolveEffectiveInstanceRoot({
    pageId: referencePageId,
    components: context.components,
    rootInstance: nested,
  }).node;
  return materialize(inherited);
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
  scope: ComponentScopeBase,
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
  rootInstance: InstanceNode,
  source: BaseNode,
  node: BaseNode,
  layerPath: ComponentLayerPath,
  worldAffine: Affine2D,
  clipChain: readonly ResolvedClipRegion[],
): ResolvedSceneTarget {
  return {
    target: layerTarget(rootInstance.id, layerPath),
    node,
    sourceNode: source,
    rootInstance,
    layerPath,
    parentTarget: parentTarget(rootInstance.id, layerPath),
    worldAffine,
    clipChain,
  };
}

function variantNode(
  context: ResolveContext,
  scope: ComponentScopeBase,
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
  const context = resolveContext(input, rootInstance);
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
      const componentText =
        source.id === variant.id
          ? null
          : resolveTextOverride(scope.ownerInstance, source, definitions);
      const effective = effectiveNode(
        context,
        scope.source.address.pageId,
        source,
        sourcePath,
        propertyVisible,
        componentText,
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
      context.rootInstance,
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
  /** Reject a known fanout before adapters or child frames are allocated. */
  preflight(pending: number): void;
  /** Charge a known batch of constant-size adapter allocations. */
  allocate(units: number): void;
  /** Observe malformed active-path reuse. May throw to reject the projection. */
  cycle(): void;
}

interface PhysicalChildrenFrame {
  readonly kind: 'children';
  readonly scope: WalkComponentScope;
  readonly parentPath: PersistentLayerPath;
  readonly parentWorld: Affine2D;
  readonly parentVisible: boolean;
  readonly parentClips: PersistentClipChain | null;
  readonly childIds: readonly string[];
  nextChild: number;
}

type InstanceTreeFrame =
  | { readonly kind: 'scope'; readonly scope: WalkComponentScope }
  | PhysicalChildrenFrame
  | { readonly kind: 'leave-physical'; readonly key: string }
  | {
      readonly kind: 'leave-variant';
      readonly variantKey: string;
      readonly physicalKey: string;
    };

function physicalSourceKey(scope: ComponentScopeBase, nodeId: string): string {
  return JSON.stringify([
    scope.source.address.pageId,
    scope.source.address.nodeId,
    nodeId,
  ]);
}

function variantSourceKey(scope: ComponentScopeBase): string {
  return JSON.stringify([
    scope.source.address.pageId,
    scope.source.address.nodeId,
    scope.variantId,
  ]);
}

/** Iteratively expand physical component layers and nested virtual instances. */
interface WalkedInstanceLayer {
  readonly path: PersistentLayerPath;
  readonly sourceNode: BaseNode;
  readonly node: BaseNode;
  /** Active variant selected for this instance occurrence, including swaps. */
  readonly activeVariant?: BaseNode;
  readonly worldAffine: Affine2D;
  readonly clipChain: PersistentClipChain | null;
}

function walkComponentScopes(
  context: ResolveContext,
  initialScope: WalkComponentScope,
  layers: WalkedInstanceLayer[],
  control?: InstanceTreeWalkControl,
): void {
  const activeVariants = new Set<string>();
  const activePhysical = new Set<string>();
  const stack: InstanceTreeFrame[] = [{ kind: 'scope', scope: initialScope }];
  let nextPathKey = 1;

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
      const variantKey = variantSourceKey(scope);
      const variant = variantNode(context, scope);
      if (!variant) continue;
      const world = variantWorld(scope.instanceWorld, variant);
      const effectiveVariant = effectiveNode(
        context,
        scope.source.address.pageId,
        variant,
        scope.pathPrefix,
        scope.visible && variant.components.appearance.visible,
      );
      const visible = effectiveVariant.components.appearance.visible;
      if (control && !visible) continue;
      if (activeVariants.has(variantKey)) {
        control?.cycle();
        continue;
      }
      const physicalKey = physicalSourceKey(scope, variant.id);
      if (activePhysical.has(physicalKey)) {
        control?.cycle();
        continue;
      }
      control?.visit();
      activeVariants.add(variantKey);
      activePhysical.add(physicalKey);
      const clips = appendPersistentClip(
        scope.clipChain,
        effectiveVariant,
        world,
      );
      const childIds = scope.source.scene.getChildIds(variant.id);
      control?.preflight(childIds.length);
      stack.push({ kind: 'leave-variant', variantKey, physicalKey });
      stack.push({
        kind: 'children',
        scope,
        parentPath: scope.pathPrefix,
        parentWorld: world,
        parentVisible: visible,
        parentClips: clips,
        childIds,
        nextChild: 0,
      });
      continue;
    }

    if (frame.nextChild >= frame.childIds.length) {
      stack.pop();
      continue;
    }
    const sourceId = frame.childIds[frame.nextChild]!;
    frame.nextChild += 1;
    const source = frame.scope.source.scene.getNode(sourceId);
    if (!source) continue;
    const logicalId = source.components.componentLayer?.id;
    if (logicalId === undefined) continue;
    const definitions = componentDefinitions(frame.scope);
    const layerPath = appendPersistentPath(
      frame.parentPath,
      logicalId,
      nextPathKey,
    );
    nextPathKey += 1;
    const propertyVisible =
      frame.parentVisible &&
      isChildVisibleInInstance(source, frame.scope.ownerInstance, definitions);
    const componentText = resolveTextOverride(
      frame.scope.ownerInstance,
      source,
      definitions,
    );
    const node = effectiveNode(
      context,
      frame.scope.source.address.pageId,
      source,
      layerPath,
      propertyVisible,
      componentText,
    );
    const world = concatAffine(frame.parentWorld, nodeLocalAffine(node));
    const nested = instanceNode(node);
    const nestedSource = nested
      ? nestedComponentScope(
          context,
          frame.scope.source.address.pageId,
          frame.scope.ownerInstance,
          definitions,
          nested,
        )
      : undefined;
    const activeVariant = nestedSource
      ? context.components.getVariant({
          pageId: nestedSource.source.address.pageId,
          componentSetId: nestedSource.source.address.nodeId,
          variantId: nestedSource.variantId,
        })
      : undefined;
    const resolved: WalkedInstanceLayer = {
      path: layerPath,
      sourceNode: source,
      node,
      activeVariant,
      worldAffine: world,
      clipChain: frame.parentClips,
    };
    const effectiveVisible = resolved.node.components.appearance.visible;
    if (control && !effectiveVisible) continue;
    const sourceKey = physicalSourceKey(frame.scope, source.id);
    if (activePhysical.has(sourceKey)) {
      control?.cycle();
      continue;
    }
    control?.visit();
    layers.push(resolved);
    const childClips = appendPersistentClip(
      frame.parentClips,
      resolved.node,
      world,
    );
    if (nested) {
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
    const childIds = frame.scope.source.scene.getChildIds(source.id);
    control?.preflight(childIds.length);
    stack.push({ kind: 'leave-physical', key: sourceKey });
    stack.push({
      kind: 'children',
      scope: frame.scope,
      parentPath: layerPath,
      parentWorld: world,
      parentVisible: effectiveVisible,
      parentClips: childClips,
      childIds,
      nextChild: 0,
    });
  }
}

/** Build only the requested instance subtree; virtual nodes stay out of SceneGraph. */
interface WalkedInstanceTree {
  readonly sourceRoot: InstanceNode;
  readonly rootInstance: InstanceNode;
  readonly rootNode: InstanceNode;
  readonly rootVariant?: BaseNode;
  readonly rootWorld: Affine2D;
  readonly layers: readonly WalkedInstanceLayer[];
}

function walkInstanceTreeInternal(
  input: ResolveInstanceTreeInput,
  control?: InstanceTreeWalkControl,
): WalkedInstanceTree | undefined {
  const sourceRoot = instanceNode(input.graph.getNode(input.instanceId));
  if (!sourceRoot) return undefined;
  const rootInstance = projectInstanceRoot(sourceRoot, input.projection);
  const context = resolveContext(input, rootInstance, control);
  const { source, node: effectiveRoot } = resolveEffectiveInstanceRoot({
    pageId: context.pageId,
    components: context.components,
    rootInstance,
  });
  const rootVariant = source
    ? context.components.getVariant({
        pageId: source.address.pageId,
        componentSetId: source.address.nodeId,
        variantId: rootInstance.components.instance.variantId,
      })
    : undefined;
  const rootWorld = effectiveInstanceRootWorldAffine(
    input.graph,
    effectiveRoot,
  );
  const layers: WalkedInstanceLayer[] = [];
  if (source !== undefined) {
    walkComponentScopes(
      context,
      {
        ownerInstance: instanceNode(effectiveRoot)!,
        source,
        variantId: rootInstance.components.instance.variantId,
        instanceWorld: rootWorld,
        pathPrefix: rootPersistentPath(context),
        visible: effectiveRoot.components.appearance.visible,
        clipChain: null,
      },
      layers,
      control,
    );
  }
  return {
    sourceRoot,
    rootInstance,
    rootNode: effectiveRoot,
    rootVariant,
    rootWorld,
    layers,
  };
}

/** Build the requested instance subtree for ordinary interactive consumers. */
export function resolveInstanceTree(
  input: ResolveInstanceTreeInput,
): ResolvedInstanceTree | undefined {
  const walked = walkInstanceTreeInternal(input);
  if (!walked) return undefined;
  const root: ResolvedSceneTarget = {
    target: nodeSceneTarget(walked.rootInstance.id),
    node: walked.rootNode,
    sourceNode: walked.sourceRoot,
    rootInstance: walked.rootInstance,
    layerPath: [],
    parentTarget:
      walked.rootInstance.parentId === null
        ? null
        : nodeSceneTarget(walked.rootInstance.parentId),
    worldAffine: walked.rootWorld,
    clipChain: [],
  };
  const layers = walked.layers.map((layer) => {
    const layerPath = materializePersistentPath(layer.path);
    return resolvedLayer(
      walked.rootInstance,
      layer.sourceNode,
      layer.node,
      layerPath,
      layer.worldAffine,
      materializePersistentClips(layer.clipChain),
    );
  });
  return { root, layers };
}

export interface ResolvedInstanceWalkNode {
  readonly key: number;
  readonly parentKey: number | null;
  readonly node: BaseNode;
  readonly sourceNode: BaseNode;
  /** Active variant selected for this occurrence, including instance swaps. */
  readonly activeVariant?: BaseNode;
  readonly worldAffine: Affine2D;
}

export interface ResolvedInstanceWalkTree {
  readonly root: ResolvedInstanceWalkNode;
  readonly layers: readonly ResolvedInstanceWalkNode[];
}

/** Bounded adapter for callers that need paint hierarchy, not selection paths. */
export function resolveInstanceTreeWithWalkControl(
  input: ResolveInstanceTreeInput,
  control: InstanceTreeWalkControl,
): ResolvedInstanceWalkTree | undefined {
  const walked = walkInstanceTreeInternal(input, control);
  if (!walked) return undefined;
  control.allocate(walked.layers.length + 1);
  return {
    root: {
      key: 0,
      parentKey: null,
      node: walked.rootNode,
      sourceNode: walked.sourceRoot,
      activeVariant: walked.rootVariant,
      worldAffine: walked.rootWorld,
    },
    layers: walked.layers.map((layer) => ({
      key: layer.path.key,
      parentKey: layer.path.parent?.key ?? 0,
      node: layer.node,
      sourceNode: layer.sourceNode,
      activeVariant: layer.activeVariant,
      worldAffine: layer.worldAffine,
    })),
  };
}
