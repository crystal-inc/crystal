import { InstanceTreeHierarchy } from './InstanceTreeHierarchy';
import { instanceContentAffine } from './instanceContentAffine';
import {
  concatAffine,
  invertAffine,
  nodeLocalAffine,
  nodeWorldAffine,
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
  AlternateVariantLayers,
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
import {
  recordInstanceTreeReads,
  type InstanceTreeMemoPass,
} from './instanceTreeMemo';
import {
  materializeInstancePropertyOverrideList,
  materializeInstancePropertyOverrides,
} from './instanceOverrideStorage';
import { materializePropertyOverrideOnNode } from '../nodes/propertySchema/accessors';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  resolveFlexLayout,
  settleNestedFlexLayout,
  type FlexLayout,
} from '../layout';
import {
  instanceLayerParentTarget,
  nodeSceneTarget,
  type SceneTarget,
} from './targets';

type InstanceNode = BaseNode & {
  components: BaseNode['components'] & {
    instance: NonNullable<BaseNode['components']['instance']>;
  };
};

export interface ResolvedClipRegion {
  /** Effective source node whose fill contour defines the hard clip. */
  readonly node: BaseNode;
  readonly worldAffine: Affine2D;
}

/** Nearest inherited clip followed by its shared outer ancestors. */
export interface ResolvedClipLink {
  readonly parent: ResolvedClipLink | null;
  readonly clip: ResolvedClipRegion;
}

export interface ResolveInstanceTreeInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly instanceId: string;
  /** Optional pure projection used to resolve a not-yet-committed switch. */
  readonly projection?: InstanceTreeProjection;
  /** Optional caller-owned aggregate budget shared across many resolutions. */
  readonly workBudget?: InstanceTreeWorkBudget;
  /**
   * Resolutions shared with the caller's other readers, through the pass of
   * the operation this read belongs to. A remembered tree is reused only where
   * this input reads exactly what its walk read.
   */
  readonly memo?: InstanceTreeMemoPass<ResolveInstanceTreeResult>;
  /**
   * What a component drawn inside its own content does to the occurrence.
   * Every reader refuses the whole tree by default; `omit` keeps the layer that
   * repeats the component and leaves its content out, so the tree is finite and
   * the rest of it can still be read (deleting such a component does).
   */
  readonly repeatedComponents?: 'reject' | 'omit';
  /**
   * Optional pure intrinsic-geometry projection for effective occurrence
   * layers. The engine owns Flex, but it deliberately does not own text/font
   * measurement; renderer callers can therefore size an overridden virtual
   * text layer before its enclosing Hug container is resolved.
   */
  readonly projectLayoutNode?: (
    node: BaseNode,
    occurrenceKey: number,
    sourceNode: BaseNode,
    instanceId: string,
  ) => BaseNode;
}

export interface InstanceTreeWorkBudget {
  readonly remaining: number;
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

export interface ResolvedInstanceLayerTarget extends ResolvedSceneTarget {
  readonly clipAncestor: ResolvedClipLink | null;
  /** Authored overrides at this occurrence, already matched during expansion. */
  readonly directOverrides: readonly InstancePropertyOverride[];
  /** Actual selected source for this occurrence, including component-property swaps. */
  readonly activeVariant?: BaseNode;
  readonly componentSourcePageId?: string;
  /** Stable occurrence-local key; avoids rebuilding full path prefixes. */
  readonly occurrenceKey: number;
  readonly occurrenceParentKey: number;
}

export interface KeyedResolvedInstanceTree extends ResolvedInstanceTree {
  readonly hierarchy: InstanceTreeHierarchy;
  readonly layers: readonly ResolvedInstanceLayerTarget[];
}

export type ResolveInstanceTreeResult =
  | { readonly status: 'resolved'; readonly tree: KeyedResolvedInstanceTree }
  | { readonly status: 'unavailable' }
  | { readonly status: 'rejected' };

interface ComponentScopeBase {
  readonly ownerInstance: InstanceNode;
  readonly source: ResolvedComponentSet;
  readonly variantId: string;
  readonly instanceWorld: Affine2D;
  readonly visible: boolean;
}

interface ComponentScope extends ComponentScopeBase {
  readonly pathPrefix: ComponentLayerPath;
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

interface PersistentClipChain extends ResolvedClipLink {
  readonly parent: PersistentClipChain | null;
  readonly length: number;
  readonly ownerKey: number;
  readonly ownerKind: 'physical' | 'variant';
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
  readonly projectLayoutNode?: ResolveInstanceTreeInput['projectLayoutNode'];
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
  ownerKey: number,
  ownerKind: PersistentClipChain['ownerKind'],
): PersistentClipChain | null {
  const clip = clipRegion(node, worldAffine);
  return clip
    ? {
        parent: chain,
        clip,
        length: (chain?.length ?? 0) + 1,
        ownerKey,
        ownerKind,
      }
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

/**
 * What a walk reads of the instance's placement: its parent's Flex layout and
 * the parent's world affine. Nothing else of the parent or the ancestors.
 */
interface InstancePlacementReads {
  parentFlexLayout(parentId: string): FlexLayout | null | undefined;
  parentWorld(parentId: string): Affine2D;
}

function graphPlacementReads(graph: SceneGraphLike): InstancePlacementReads {
  return {
    parentFlexLayout: (parentId) => parentFlexLayoutOf(graph, parentId),
    parentWorld: (parentId) => nodeWorldAffine(graph, parentId),
  };
}

function parentFlexLayoutOf(
  graph: SceneGraphLike,
  parentId: string,
): FlexLayout | null | undefined {
  return graph.getNode(parentId)?.components.children?.flexLayout;
}

function applyParentOwnedInstanceSize(
  placement: InstancePlacementReads,
  concrete: InstanceNode,
  effective: InstanceNode,
): InstanceNode {
  if (concrete.parentId === null) return effective;
  const hasLayout = placement.parentFlexLayout(concrete.parentId) !== undefined;
  const layoutChild = concrete.components.layoutChild;
  if (!hasLayout || !layoutChild) return effective;
  const ownsHorizontal = layoutChild.sizing.horizontal === 'fill';
  const ownsVertical = layoutChild.sizing.vertical === 'fill';
  if (!ownsHorizontal && !ownsVertical) return effective;
  const transform = { ...effective.components.transform };
  if (ownsHorizontal) transform.width = concrete.components.transform.width;
  if (ownsVertical) transform.height = concrete.components.transform.height;
  return {
    ...effective,
    components: { ...effective.components, transform },
  };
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
    return materializeInstancePropertyOverrideList(
      node,
      layerPath.overrides?.direct ?? [],
    );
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
  const inherited = (() => {
    if (source === undefined || variant === undefined) {
      return input.rootInstance;
    }
    const components = {
      ...input.rootInstance.components,
      transform: {
        ...input.rootInstance.components.transform,
        width: variant.components.transform.width,
        height: variant.components.transform.height,
      },
    };
    // Container layout is source-owned. Do not trust the creation-time
    // snapshot on the concrete instance: resolving from the active variant is
    // what makes settled main-component edits propagate without a nudge.
    for (const key of [
      'children',
      'cornerRadius',
      'cornerSmoothing',
    ] as const) {
      const value = variant.components[key];
      if (value === undefined) delete components[key];
      else components[key] = value as never;
    }
    return {
      ...input.rootInstance,
      name: source.node.name,
      components,
    };
  })();
  const overrides =
    input.rootInstance.components.instanceOverrides?.properties ?? [];
  const node = materializeInstancePropertyOverrides(
    inherited,
    [],
    overrides,
  ) as InstanceNode;
  return { source, node };
}

export function effectiveInstanceRootWorldAffine(
  graph: SceneGraphLike,
  root: InstanceNode,
): Affine2D {
  return placedInstanceRootWorldAffine(graphPlacementReads(graph), root);
}

function placedInstanceRootWorldAffine(
  placement: InstancePlacementReads,
  root: InstanceNode,
): Affine2D {
  const local = nodeLocalAffine(root);
  return root.parentId === null
    ? local
    : concatAffine(placement.parentWorld(root.parentId), local);
}

function clipRegion(
  node: BaseNode,
  worldAffine: Affine2D,
): ResolvedClipRegion | undefined {
  return node.components.children?.clipContent
    ? {
        node,
        worldAffine,
      }
    : undefined;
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
    parentTarget: instanceLayerParentTarget(rootInstance.id, layerPath),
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

interface LayerPrefix {
  source: BaseNode;
  consumed: number;
}

function variantAddress(scope: ComponentScope) {
  return {
    pageId: scope.source.address.pageId,
    componentSetId: scope.source.address.nodeId,
    variantId: scope.variantId,
  };
}

function preferredPrefix(
  context: ResolveContext,
  scope: ComponentScope,
  remaining: ComponentLayerPath,
): LayerPrefix | undefined {
  const address = variantAddress(scope);
  for (let length = remaining.length; length > 0; length--) {
    const source = context.components.getVariantLayer({
      ...address,
      layerPath: remaining.slice(0, length),
    });
    if (source) return { source, consumed: length };
  }
}

function* layerPrefixes(
  context: ResolveContext,
  scope: ComponentScope,
  remaining: ComponentLayerPath,
  alternates: AlternateVariantLayers | undefined,
): Generator<LayerPrefix> {
  if (!alternates) {
    const found = preferredPrefix(context, scope, remaining);
    if (found) yield found;
    return;
  }
  const address = variantAddress(scope);
  for (let length = remaining.length; length > 0; length--) {
    const path = remaining.slice(0, length);
    const source = context.components.getVariantLayer({
      ...address,
      layerPath: path,
    });
    if (source && (length === remaining.length || source.components.instance))
      yield { source, consumed: length };
    for (const other of alternates(path))
      if (length === remaining.length || other.components.instance)
        yield { source: other, consumed: length };
  }
}

/** Resolve one instance-layer path in time proportional to its nesting depth. */
export function resolveInstanceLayer(
  input: ResolveInstanceTreeInput & { readonly layerPath: ComponentLayerPath },
): ResolvedSceneTarget | undefined {
  return input.layerPath.length
    ? createInstanceLayerLookup(input)(input.layerPath)
    : undefined;
}

/** Reuse one instance root and override-path index for several synchronous
 * reads of the same scene state. No document data is retained after the read. */
export function createInstanceLayerLookup(
  lookupInput: ResolveInstanceTreeInput,
): (path: ComponentLayerPath) => ResolvedSceneTarget | undefined {
  const input = {
    ...lookupInput,
    components: walkComponentReader(lookupInput.components),
  };
  const sourceRoot = instanceNode(input.graph.getNode(input.instanceId));
  if (!sourceRoot) return () => undefined;
  const rootInstance = projectInstanceRoot(sourceRoot, input.projection);
  const context = resolveContext(input, rootInstance);
  const { source, node } = resolveEffectiveInstanceRoot({
    pageId: context.pageId,
    components: context.components,
    rootInstance,
  });
  const effectiveRoot = applyParentOwnedInstanceSize(
    graphPlacementReads(input.graph),
    sourceRoot,
    node,
  );
  if (!source) return () => undefined;
  const rootScope: ComponentScope = {
    ownerInstance: instanceNode(effectiveRoot)!,
    source,
    variantId: rootInstance.components.instance.variantId,
    instanceWorld: effectiveInstanceRootWorldAffine(input.graph, effectiveRoot),
    pathPrefix: [],
    visible: effectiveRoot.components.appearance.visible,
  };
  const key = variantSourceKey(rootScope);
  const variant = variantNode(context, rootScope);
  const alternates = context.components.alternateVariantLayers?.(
    variantAddress(rootScope),
  );
  return (path) =>
    resolveLayerPath(context, rootScope, path, key, variant, alternates);
}

function resolveLayerPath(
  context: ResolveContext,
  scope: ComponentScope,
  path: ComponentLayerPath,
  key: string,
  variant: BaseNode | undefined,
  alternates: AlternateVariantLayers | undefined,
): ResolvedSceneTarget | undefined {
  let remaining = path;
  const clips: ResolvedClipRegion[] = [];
  const active = new Set<string>();
  while (remaining.length && variant) {
    if (active.has(key)) return;
    if (alternates)
      return resolveSharedPath(
        context,
        scope,
        remaining,
        active,
        clips,
        alternates,
      );
    active.add(key);
    const found = preferredPrefix(context, scope, remaining);
    if (!found) return;
    const next = resolveLayerPrefix(
      context,
      scope,
      remaining,
      variant,
      found,
      clips,
    );
    if (!next || 'target' in next) return next;
    scope = next;
    remaining = remaining.slice(found.consumed);
    key = variantSourceKey(scope);
    variant = variantNode(context, scope);
    alternates = context.components.alternateVariantLayers?.(
      variantAddress(scope),
    );
  }
}

/** Only ambiguous variants need backtracking. Successful candidates always take their own
 * transform and clipping. A failed suffix is reusable if the ancestors that blocked
 * it are still active. Within one query the suffix fixes every root override; membership
 * depends only on the selected variant and its owner's component property values (swaps). */
function resolveSharedPath(
  context: ResolveContext,
  scope: ComponentScope,
  remaining: ComponentLayerPath,
  active: Set<string>,
  clips: ResolvedClipRegion[],
  alternates: AlternateVariantLayers,
): ResolvedSceneTarget | undefined {
  const absent = new Set<string>();
  const blocked = new Map<string, Set<string>[]>();
  const frames: {
    scope: ComponentScope;
    remaining: ComponentLayerPath;
    variant: BaseNode;
    key: string;
    proof: string;
    blockers?: Set<string>;
    clipCount: number;
    prefixes: Generator<LayerPrefix>;
  }[] = [];
  function noteBlocker(key: string) {
    const frame = frames.at(-1);
    if (frame) (frame.blockers ??= new Set()).add(key);
  }
  const contains = (
    superset: ReadonlySet<string>,
    subset: ReadonlySet<string>,
  ) => {
    for (const key of subset) if (!superset.has(key)) return false;
    return true;
  };
  function enter(
    scope: ComponentScope,
    remaining: ComponentLayerPath,
    alternatives?: AlternateVariantLayers,
  ) {
    const key = variantSourceKey(scope);
    if (active.has(key)) {
      noteBlocker(key);
      return;
    }
    const proof = JSON.stringify([
      key,
      remaining.length,
      scope.ownerInstance.components.componentProperties?.values,
    ]);
    if (absent.has(proof)) return;
    const prior = blocked.get(proof)?.find((keys) => contains(active, keys));
    if (prior) {
      for (const key of prior) noteBlocker(key);
      return;
    }
    const variant = variantNode(context, scope);
    if (!variant) return;
    active.add(key);
    frames.push({
      scope,
      remaining,
      variant,
      key,
      proof,
      clipCount: clips.length,
      prefixes: layerPrefixes(
        context,
        scope,
        remaining,
        alternatives ??
          context.components.alternateVariantLayers?.(variantAddress(scope)),
      ),
    });
  }
  enter(scope, remaining, alternates);
  while (frames.length) {
    const frame = frames[frames.length - 1]!;
    clips.length = frame.clipCount;
    const candidate = frame.prefixes.next();
    if (candidate.done) {
      active.delete(frame.key);
      frames.pop();
      const keys = frame.blockers;
      // This variant is entered on every visit to the same suffix. Only
      // blockers still outside the frame constrain reuse in another branch.
      keys?.delete(frame.key);
      if (!keys?.size) {
        absent.add(frame.proof);
        blocked.delete(frame.proof);
      } else {
        const prior = blocked.get(frame.proof) ?? [];
        // Keep minimal sufficient blocker sets; supersets add no evidence.
        const relevant = prior.filter((other) => !contains(other, keys));
        relevant.push(keys);
        blocked.set(frame.proof, relevant);
        for (const key of keys) noteBlocker(key);
      }
      continue;
    }
    const found = candidate.value;
    const next = resolveLayerPrefix(
      context,
      frame.scope,
      frame.remaining,
      frame.variant,
      found,
      clips,
    );
    if (!next) continue;
    if ('target' in next) return next;
    enter(next, frame.remaining.slice(found.consumed));
  }
}

function resolveLayerPrefix(
  context: ResolveContext,
  scope: ComponentScope,
  remaining: ComponentLayerPath,
  variant: BaseNode,
  found: LayerPrefix,
  clips: ResolvedClipRegion[],
): ResolvedSceneTarget | ComponentScope | undefined {
  const chain = sourceChain(scope.source.scene, variant.id, found.source.id);
  if (!chain) return;

  const definitions = componentDefinitions(scope);
  const completePath = [
    ...scope.pathPrefix,
    ...remaining.slice(0, found.consumed),
  ];
  const traversedPath = [...scope.pathPrefix];
  let world = scope.instanceWorld;
  let visible = scope.visible;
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
    world = concatAffine(
      world,
      source.id === variant.id
        ? instanceContentAffine(effective)
        : nodeLocalAffine(effective),
    );
    visible = effective.components.appearance.visible;
    if (source.id === found.source.id) targetNode = effective;
    if (source.id !== found.source.id) {
      const clip = clipRegion(effective, world);
      if (clip) clips.push(clip);
    }
  }
  if (targetNode === undefined) return;

  if (found.consumed === remaining.length)
    return resolvedLayer(
      context.rootInstance,
      found.source,
      targetNode,
      completePath,
      world,
      clips,
    );

  const nested = instanceNode(targetNode);
  if (!nested) return;
  const nestedSource = nestedComponentScope(
    context,
    scope.source.address.pageId,
    scope.ownerInstance,
    definitions,
    nested,
  );
  if (nestedSource === undefined) return;
  const clip = clipRegion(found.source, world);
  if (clip) clips.push(clip);
  return {
    ownerInstance: nested,
    source: nestedSource.source,
    variantId: nestedSource.variantId,
    instanceWorld: world,
    pathPrefix: completePath,
    visible,
  };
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

const DEFAULT_INSTANCE_TREE_WORK_LIMIT = 1_000_000;
/** Work units a page may spend per physical node it holds. */
const INSTANCE_TREE_WORK_UNITS_PER_NODE = 64;

/**
 * The work one view over a whole page may spend resolving its instances: the
 * default, or the page's size times a fixed allowance when that is larger.
 * The limit exists to refuse an instance tree that multiplies (nested
 * instances fan out exponentially from a few nodes); a page that is simply
 * large asks for work in proportion to its size and is not that case. Measured:
 * a 100 000-node page of boards with component cards needs 1.19M units.
 */
export function instanceTreeWorkLimitForPage(nodeCount: number): number {
  return Math.max(
    DEFAULT_INSTANCE_TREE_WORK_LIMIT,
    Math.floor(nodeCount) * INSTANCE_TREE_WORK_UNITS_PER_NODE,
  );
}

class InstanceTreeProjectionRejected extends Error {}

interface MutableInstanceTreeWorkBudget {
  remaining: number;
  readPageSize?: () => number;
}

const instanceTreeWorkBudgetState = new WeakMap<
  InstanceTreeWorkBudget,
  MutableInstanceTreeWorkBudget
>();

/** Ordinary interactive callers share the same fail-closed traversal policy
 * as controlled export callers instead of receiving a truncated occurrence. */
export function createInstanceTreeWorkBudget(
  maxWorkUnits = DEFAULT_INSTANCE_TREE_WORK_LIMIT,
): InstanceTreeWorkBudget {
  const state: MutableInstanceTreeWorkBudget = {
    remaining:
      Number.isSafeInteger(maxWorkUnits) && maxWorkUnits >= 0
        ? maxWorkUnits
        : 0,
  };
  const budget = {
    get remaining(): number {
      includePageAllowance(state);
      return state.remaining;
    },
  };
  instanceTreeWorkBudgetState.set(budget, state);
  return budget;
}

/** Size an aggregate budget on demand. Small reads fit on every page, including
 * projected pages whose exact node count would require materializing the view. */
export function createPageInstanceTreeWorkBudget(
  readNodeCount: () => number,
): InstanceTreeWorkBudget {
  const budget = createInstanceTreeWorkBudget();
  instanceTreeWorkBudgetState.get(budget)!.readPageSize = readNodeCount;
  return budget;
}

function includePageAllowance(state: MutableInstanceTreeWorkBudget): void {
  if (!state.readPageSize) return;
  const limit = instanceTreeWorkLimitForPage(state.readPageSize());
  delete state.readPageSize;
  if (Number.isSafeInteger(limit))
    state.remaining += limit - DEFAULT_INSTANCE_TREE_WORK_LIMIT;
}

function defaultInstanceTreeWalkControl(
  sharedBudget?: InstanceTreeWorkBudget,
): InstanceTreeWalkControl {
  const budget =
    sharedBudget ??
    createInstanceTreeWorkBudget(DEFAULT_INSTANCE_TREE_WORK_LIMIT);
  const state = instanceTreeWorkBudgetState.get(budget);
  const reject = (): never => {
    if (state) {
      state.remaining = 0;
      delete state.readPageSize;
    }
    throw new InstanceTreeProjectionRejected();
  };
  const requireState = (): MutableInstanceTreeWorkBudget => state ?? reject();
  const admit = (units: number): MutableInstanceTreeWorkBudget => {
    const current = requireState();
    if (!Number.isSafeInteger(units) || units < 0) reject();
    if (units > current.remaining) {
      includePageAllowance(current);
      if (units > current.remaining) reject();
    }
    return current;
  };
  const charge = (units: number): void => {
    const current = admit(units);
    current.remaining -= units;
  };
  return {
    visit: () => charge(1),
    preflight: admit,
    allocate: charge,
    cycle: () => {
      throw new InstanceTreeProjectionRejected();
    },
  };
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
  readonly componentSourcePageId?: string;
  readonly worldAffine: Affine2D;
  readonly clipChain: PersistentClipChain | null;
}

function walkComponentScopes(
  context: ResolveContext,
  initialScope: WalkComponentScope,
  layers: WalkedInstanceLayer[],
  control?: InstanceTreeWalkControl,
  pruneHidden = control !== undefined,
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
      const world = concatAffine(
        scope.instanceWorld,
        instanceContentAffine(variant),
      );
      const effectiveVariant = effectiveNode(
        context,
        scope.source.address.pageId,
        variant,
        scope.pathPrefix,
        scope.visible && variant.components.appearance.visible,
      );
      const visible = effectiveVariant.components.appearance.visible;
      if (pruneHidden && !visible) continue;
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
        scope.pathPrefix.key,
        'variant',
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
    const effective = effectiveNode(
      context,
      frame.scope.source.address.pageId,
      source,
      layerPath,
      propertyVisible,
      componentText,
    );
    const node =
      context.projectLayoutNode?.(
        effective,
        layerPath.key,
        source,
        context.rootInstance.id,
      ) ?? effective;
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
      componentSourcePageId: nestedSource?.source.address.pageId,
      worldAffine: world,
      clipChain: frame.parentClips,
    };
    const effectiveVisible = resolved.node.components.appearance.visible;
    if (pruneHidden && !effectiveVisible) continue;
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
      layerPath.key,
      'physical',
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

/** Resolve current Flex for a virtual occurrence without persisting derived overrides. */
function projectWalkedInstanceLayout(
  walked: WalkedInstanceTree,
  control?: InstanceTreeWalkControl,
  parentLayout: FlexLayout | null = null,
): WalkedInstanceTree | undefined {
  const entryCount = walked.layers.length + 1;
  // Nodes, adjacency, original/projected worlds, and clip lookup maps are all
  // linear in the occurrence. Charge them before constructing adapters.
  control?.preflight(entryCount * 6);
  control?.allocate(entryCount * 6);
  const entries = [
    { key: 0, parentKey: null, node: walked.rootNode },
    ...walked.layers.map((layer) => ({
      key: layer.path.key,
      parentKey: layer.path.parent?.key ?? 0,
      node: layer.node,
    })),
  ];
  const nodes = new Map(
    entries.map(({ key, node }) => [
      key,
      {
        ...node,
        id: `instance-occurrence:${key}`,
        components: {
          ...node.components,
          transform: { ...node.components.transform },
        },
      } as BaseNode,
    ]),
  );
  const children = new Map<number, number[]>();
  for (const { key, parentKey } of entries) {
    if (parentKey === null) continue;
    const list = children.get(parentKey) ?? [];
    list.push(key);
    children.set(parentKey, list);
  }

  // Start bottom-up for Hug. When a parent assigns a Fill child a new size,
  // only that child's layout needs to propagate it down the occurrence.
  const layoutParents = new Map<number, number | null>();
  for (const { key, parentKey, node } of entries) {
    if (node.components.children?.flexLayout) layoutParents.set(key, parentKey);
  }
  const settled = settleNestedFlexLayout(
    [...layoutParents.keys()].reverse(),
    (key, changed) => {
      control?.visit();
      const parentKey = layoutParents.get(key) ?? null;
      const container = nodes.get(key)!;
      const childKeys = children.get(key) ?? [];
      control?.preflight(childKeys.length);
      control?.allocate(childKeys.length);
      const directChildren = childKeys.map((childKey) => nodes.get(childKey)!);
      let resolution: ReturnType<typeof resolveFlexLayout>;
      try {
        const authored = createRuntimeFlexState(
          container,
          directChildren,
          { surface: 'resolved-instance', revision: 'crystal-flex-1' },
          container.components.appearance.visible,
          undefined,
          parentKey === null
            ? parentLayout
            : (nodes.get(parentKey)?.components.children?.flexLayout ?? null),
        );
        if (authored === null) return true;
        const canonical = canonicalizeFlexState(authored);
        if (
          canonical.diagnostics.length > 0 ||
          canonical.truncatedDiagnosticCount > 0
        ) {
          return false;
        }
        resolution = resolveFlexLayout(canonical.state);
        if (resolution.diagnostics.length > 0) return false;
      } catch {
        // Persisted malformed layout must not leak a partially projected
        // occurrence to selection, detach, export, or native transport.
        return false;
      }
      const nextContainer = {
        ...container.components.transform,
        ...resolution.container,
      };
      if (
        changed(key, parentKey, container.components.transform, nextContainer)
      ) {
        nodes.set(key, {
          ...container,
          components: { ...container.components, transform: nextContainer },
        });
      }
      for (const [childId, geometry] of resolution.items) {
        const childKey = Number(childId.slice('instance-occurrence:'.length));
        const child = nodes.get(childKey);
        if (!child) continue;
        const next = { ...child.components.transform, ...geometry };
        if (!changed(childKey, key, child.components.transform, next)) continue;
        nodes.set(childKey, {
          ...child,
          components: { ...child.components, transform: next },
        });
      }
      return true;
    },
  );
  if (!settled.converged) {
    // A refused solve is not a cycle; only geometry still moving is one.
    if (!settled.rejected) control?.cycle();
    return undefined;
  }

  const rootProjected = nodes.get(0)! as InstanceNode;
  const originalWorlds = new Map<number, Affine2D>([
    [0, walked.rootWorld],
    ...walked.layers.map(
      (layer) => [layer.path.key, layer.worldAffine] as const,
    ),
  ]);
  const rootParentWorld = concatAffine(
    walked.rootWorld,
    invertAffine(nodeLocalAffine(walked.rootNode)),
  );
  const projectedRootWorld = concatAffine(
    rootParentWorld,
    nodeLocalAffine(rootProjected),
  );
  const worlds = new Map<number, Affine2D>([[0, projectedRootWorld]]);
  const projectedLayers = walked.layers.map((layer) => {
    const node = nodes.get(layer.path.key)!;
    const parentKey = layer.path.parent?.key ?? 0;
    const originalParentWorld = originalWorlds.get(parentKey)!;
    const projectedParentWorld = worlds.get(parentKey)!;
    // Preserve the virtual scope between a logical parent and this physical
    // source node (the active variant transform, including nested instances).
    // Rebuilding as only parent * nodeLocal would silently discard that scope.
    const scopeBridge = concatAffine(
      concatAffine(invertAffine(originalParentWorld), layer.worldAffine),
      invertAffine(nodeLocalAffine(layer.node)),
    );
    const worldAffine = concatAffine(
      concatAffine(projectedParentWorld, scopeBridge),
      nodeLocalAffine(node),
    );
    worlds.set(layer.path.key, worldAffine);
    return {
      ...layer,
      node: { ...node, id: layer.node.id, parentId: layer.node.parentId },
      worldAffine,
    };
  });
  const projectedLayerByKey = new Map(
    projectedLayers.map((layer) => [layer.path.key, layer]),
  );
  const projectClip = (link: PersistentClipChain): ResolvedClipRegion => {
    if (link.ownerKind === 'physical') {
      const projected = projectedLayerByKey.get(link.ownerKey);
      return projected === undefined
        ? link.clip
        : { node: projected.node, worldAffine: projected.worldAffine };
    }
    const originalOwnerWorld = originalWorlds.get(link.ownerKey);
    const projectedOwnerWorld = worlds.get(link.ownerKey);
    const projectedOwnerNode = nodes.get(link.ownerKey);
    if (
      originalOwnerWorld === undefined ||
      projectedOwnerWorld === undefined ||
      projectedOwnerNode === undefined
    ) {
      return link.clip;
    }
    const projectedClipNode = {
      ...link.clip.node,
      components: {
        ...link.clip.node.components,
        transform: {
          ...link.clip.node.components.transform,
          width: projectedOwnerNode.components.transform.width,
          height: projectedOwnerNode.components.transform.height,
        },
      },
    };
    const scopeBridge = concatAffine(
      concatAffine(invertAffine(originalOwnerWorld), link.clip.worldAffine),
      invertAffine(nodeLocalAffine(link.clip.node)),
    );
    return {
      node: projectedClipNode,
      worldAffine: concatAffine(
        concatAffine(projectedOwnerWorld, scopeBridge),
        nodeLocalAffine(projectedClipNode),
      ),
    };
  };
  const clipMemo = new Map<PersistentClipChain, PersistentClipChain>();
  const projectedClipChain = (
    chain: PersistentClipChain | null,
  ): PersistentClipChain | null => {
    if (chain === null) return null;
    const pending: PersistentClipChain[] = [];
    let current: PersistentClipChain | null = chain;
    while (current !== null && !clipMemo.has(current)) {
      pending.push(current);
      current = current.parent;
    }
    let projected = current === null ? null : clipMemo.get(current)!;
    while (pending.length > 0) {
      const link = pending.pop()!;
      control?.preflight(2);
      control?.visit();
      control?.allocate(1);
      projected = {
        parent: projected,
        clip: projectClip(link),
        length: (projected?.length ?? 0) + 1,
        ownerKey: link.ownerKey,
        ownerKind: link.ownerKind,
      };
      clipMemo.set(link, projected);
    }
    return projected;
  };
  const layers = projectedLayers.map((layer) => ({
    ...layer,
    clipChain: projectedClipChain(layer.clipChain),
  }));
  return {
    ...walked,
    rootWorld: projectedRootWorld,
    rootNode: {
      ...rootProjected,
      id: walked.rootNode.id,
      parentId: walked.rootNode.parentId,
    },
    layers,
  };
}

function walkInstanceTreeInternal(
  input: ResolveInstanceTreeInput,
  control?: InstanceTreeWalkControl,
  pruneHidden = control !== undefined,
  placement: InstancePlacementReads = graphPlacementReads(input.graph),
): WalkedInstanceTree | undefined {
  const sourceRoot = instanceNode(input.graph.getNode(input.instanceId));
  if (!sourceRoot) return undefined;
  const rootInstance = projectInstanceRoot(sourceRoot, input.projection);
  const context = resolveContext(input, rootInstance, control);
  const { source, node } = resolveEffectiveInstanceRoot({
    pageId: context.pageId,
    components: context.components,
    rootInstance,
  });
  const effectiveRoot = applyParentOwnedInstanceSize(
    placement,
    sourceRoot,
    node,
  );
  const rootVariant = source
    ? context.components.getVariant({
        pageId: source.address.pageId,
        componentSetId: source.address.nodeId,
        variantId: rootInstance.components.instance.variantId,
      })
    : undefined;
  const rootWorld = placedInstanceRootWorldAffine(placement, effectiveRoot);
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
      pruneHidden,
    );
  }
  return projectWalkedInstanceLayout(
    {
      sourceRoot,
      rootInstance,
      rootNode: effectiveRoot,
      rootVariant,
      rootWorld,
      layers,
    },
    control,
    sourceRoot.parentId
      ? placement.parentFlexLayout(sourceRoot.parentId)
      : null,
  );
}

/** Build the requested instance subtree with a reasoned fail-closed result. */
export function resolveInstanceTreeResult(
  input: ResolveInstanceTreeInput,
): ResolveInstanceTreeResult {
  // A projected switch is a question about a state no view holds, and a tree
  // with repeated components left out is not the one the other readers share.
  const memo =
    input.projection === undefined && input.repeatedComponents !== 'omit'
      ? input.memo
      : undefined;
  if (memo === undefined) return resolveUnmemoized(input);
  if (instanceNode(input.graph.getNode(input.instanceId)) === undefined) {
    return { status: 'unavailable' };
  }
  const read = { ...input, components: walkComponentReader(input.components) };
  const entry = memo.lookup(input.instanceId, read);
  if (entry !== undefined) {
    // The walk would charge the same work: admit it exactly as the walk would.
    const control = defaultInstanceTreeWalkControl(input.workBudget);
    try {
      control.preflight(entry.peak);
      control.allocate(entry.charged);
    } catch (error) {
      if (error instanceof InstanceTreeProjectionRejected)
        return { status: 'rejected' };
      throw error;
    }
    return entry.result;
  }
  if (!memo.remembers) return resolveWalk(read);
  const recorded = recordInstanceTreeReads(read);
  const meter = { charged: 0, peak: 0 };
  const result = resolveWalk(recorded.input, meter, {
    parentFlexLayout: (parentId) =>
      recorded.derive(parentId, parentFlexLayoutOf),
    parentWorld: (parentId) => recorded.derive(parentId, nodeWorldAffine),
  });
  if (result.status === 'resolved')
    memo.store(
      input.instanceId,
      {
        pageId: input.pageId,
        result,
        charged: meter.charged,
        peak: meter.peak,
      },
      recorded.recording,
    );
  return result;
}

interface InstanceTreeWorkMeter {
  charged: number;
  peak: number;
}

function meteredControl(
  control: InstanceTreeWalkControl,
  meter: InstanceTreeWorkMeter | undefined,
): InstanceTreeWalkControl {
  if (meter === undefined) return control;
  const need = (units: number) => {
    meter.peak = Math.max(meter.peak, meter.charged + units);
  };
  return {
    visit: () => {
      need(1);
      control.visit();
      meter.charged += 1;
    },
    preflight: (pending) => {
      need(pending);
      control.preflight(pending);
    },
    allocate: (units) => {
      need(units);
      control.allocate(units);
      meter.charged += units;
    },
    cycle: () => control.cycle(),
  };
}

/**
 * What a walk reads of a component SET node: its name (the root's), its
 * property definitions and its default variant. Its placement on the canvas
 * is no part of any occurrence, so a walk is handed only these fields and a
 * remembered walk is not discarded because its set was moved.
 */
function componentSetAsWalkReads(node: BaseNode): BaseNode {
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components: {
      componentSet: node.components.componentSet,
      componentPropertyDefs: node.components.componentPropertyDefs,
    },
  } as BaseNode;
}

function walkComponentReader(
  components: ComponentIndexReader,
): ComponentIndexReader {
  const reader: ComponentIndexReader = {
    resolveComponentSet: (reference) => {
      const source = components.resolveComponentSet(reference);
      return source === undefined
        ? undefined
        : { ...source, node: componentSetAsWalkReads(source.node) };
    },
    getComponentSet: (address) => components.getComponentSet(address),
    getVariant: (address) => components.getVariant(address),
    getVariantLayer: (address) => components.getVariantLayer(address),
    getInstances: (address) => components.getInstances(address),
  };
  if (components.alternateVariantLayers !== undefined)
    reader.alternateVariantLayers = (address) =>
      components.alternateVariantLayers!(address);
  return reader;
}

function resolveUnmemoized(
  input: ResolveInstanceTreeInput,
): ResolveInstanceTreeResult {
  return resolveWalk({
    ...input,
    components: walkComponentReader(input.components),
  });
}

/** The walk itself, over a reader that already narrowed set nodes. */
function resolveWalk(
  input: ResolveInstanceTreeInput,
  meter?: InstanceTreeWorkMeter,
  placement?: InstancePlacementReads,
): ResolveInstanceTreeResult {
  if (instanceNode(input.graph.getNode(input.instanceId)) === undefined) {
    return { status: 'unavailable' };
  }
  const walkControl = defaultInstanceTreeWalkControl(input.workBudget);
  const control = meteredControl(
    input.repeatedComponents === 'omit'
      ? { ...walkControl, cycle: () => {} }
      : walkControl,
    meter,
  );
  try {
    const walked = walkInstanceTreeInternal(input, control, false, placement);
    if (walked === undefined) return { status: 'rejected' };
    control.allocate(walked.layers.length * 2 + 1);

    // Selection paths and clip chains are persistent during the walk. Materialize
    // only those arrays a consumer reads. Each immutable link owns one result.
    const paths = new WeakMap<PersistentLayerPath, ComponentLayerPath>();
    const clips = new WeakMap<
      PersistentClipChain,
      readonly ResolvedClipRegion[]
    >();
    const emptyClips: readonly ResolvedClipRegion[] = [];
    const emptyOverrides: readonly InstancePropertyOverride[] = [];
    const readPath = (path: PersistentLayerPath): ComponentLayerPath => {
      const prior = paths.get(path);
      if (prior) return prior;
      const value = materializePersistentPath(path);
      paths.set(path, value);
      return value;
    };
    const readClips = (
      chain: PersistentClipChain | null,
    ): readonly ResolvedClipRegion[] => {
      if (!chain) return emptyClips;
      const prior = clips.get(chain);
      if (prior) return prior;
      const value = materializePersistentClips(chain);
      clips.set(chain, value);
      return value;
    };
    const root: ResolvedSceneTarget = {
      target: nodeSceneTarget(walked.rootInstance.id),
      node: walked.rootNode,
      activeVariant: walked.rootVariant,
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
    const instanceId = walked.rootInstance.id;
    const targetFor = (path: PersistentLayerPath) => ({
      kind: 'instance-layer' as const,
      instanceId,
      get layerPath() {
        return readPath(path);
      },
    });
    const layers = walked.layers.map(
      ({
        path,
        clipChain,
        node,
        sourceNode,
        worldAffine,
        activeVariant,
        componentSourcePageId,
      }) => ({
        target: targetFor(path),
        node,
        sourceNode,
        rootInstance: walked.rootInstance,
        get layerPath() {
          return readPath(path);
        },
        parentTarget: path.parent?.length
          ? targetFor(path.parent)
          : root.target,
        worldAffine,
        clipAncestor: clipChain,
        get clipChain() {
          return readClips(clipChain);
        },
        activeVariant,
        componentSourcePageId,
        directOverrides: path.overrides?.direct ?? emptyOverrides,
        occurrenceKey: path.key,
        occurrenceParentKey: path.parent?.key ?? 0,
      }),
    );
    // This immutable projection owns its linear-size edge index. Paint-only
    // consumers never request it.
    let hierarchy: InstanceTreeHierarchy | undefined;
    return {
      status: 'resolved',
      tree: {
        root,
        layers,
        get hierarchy() {
          return (hierarchy ??= new InstanceTreeHierarchy(root, layers));
        },
      },
    };
  } catch (error) {
    if (error instanceof InstanceTreeProjectionRejected) {
      return { status: 'rejected' };
    }
    throw error;
  }
}

/** Compatibility adapter for ordinary interactive consumers. */
export function resolveInstanceTree(
  input: ResolveInstanceTreeInput,
): KeyedResolvedInstanceTree | undefined {
  const result = resolveInstanceTreeResult(input);
  return result.status === 'resolved' ? result.tree : undefined;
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
  const walked = walkInstanceTreeInternal(
    { ...input, components: walkComponentReader(input.components) },
    control,
  );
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
