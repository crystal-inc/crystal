import { InstanceTreeHierarchy } from './InstanceTreeHierarchy';
import { instanceContentAffine } from './instanceContentAffine';
import {
  concatAffine,
  invertAffine,
  nodeLocalAffine,
  nodeWorldAffine,
  withGeometryAtItsSize,
  type Affine2D,
} from '../geometry';
import { hasComponent } from '../nodes/guards';
import type {
  BaseNode,
  ComponentPropertyDef,
  TransformComponent,
} from '../nodes/types';
import {
  resolveBoundVisibility,
  resolveComponentPropertyValue,
  resolveTextOverride,
} from './componentProperties';
import type {
  AlternateVariantLayers,
  ComponentIndexReader,
  ComponentNodeAddress,
  ComponentSourceScene,
  ResolvedComponentSet,
} from './ComponentIndexReader';
import type {
  ComponentLayerId,
  ComponentLayerPath,
  InstancePropertyOverride,
} from './componentIdentity';
import type { ResolvedSceneTarget } from './resolveSceneTarget';
import {
  recordInstanceTreeReads,
  type InstanceTreeGraph,
  type InstanceTreeMemoPass,
  type OccurrenceLayoutProjector,
} from './instanceTreeMemo';
import {
  instanceKindKey,
  instanceKindOf,
  type InstanceKind,
  type InstanceNode,
  type ParentOwnedAxes,
} from './instanceKind';
import {
  appliesToInstanceBody,
  isConcreteInstanceSourceProperty,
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

export interface ResolvedClipRegion {
  /** Effective source node whose fill contour defines the hard clip. */
  readonly node: BaseNode;
  readonly worldAffine: Affine2D;
}

/** Nearest inherited clip followed by its shared outer ancestors. */
export interface ResolvedClipLink {
  /** Tree-local ownership disambiguates clips across pages and repeated sources. */
  readonly ownerKey?: number;
  readonly ownerKind?: 'physical' | 'variant';
  readonly parent: ResolvedClipLink | null;
  readonly clip: ResolvedClipRegion;
}

export interface ResolveInstanceTreeInput {
  readonly pageId: string;
  /** Holds the instance and its ancestors; sources come from `components`. */
  readonly graph: InstanceTreeGraph;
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
  readonly memo?: InstanceTreeMemoPass;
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
  readonly projectLayoutNode?: OccurrenceLayoutProjector;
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

/**
 * What one instance inside the resolved component keeps on a layer below it.
 * A layer carries one per such instance around it, innermost first.
 */
export interface KeptLayerOverrides {
  /** The occurrence that keeps them. */
  readonly ownerKey: number;
  readonly direct: readonly InstancePropertyOverride[];
}

/** One laid-out layer of an occurrence, without a place in the scene. */
export interface InstanceOccurrenceLayer {
  readonly node: BaseNode;
  readonly sourceNode: BaseNode;
  /** The resolved instance's own overrides at this occurrence, already matched
   * during expansion. They apply on top of {@link keptOverrides}. */
  readonly directOverrides: readonly InstancePropertyOverride[];
  /** Overrides of the instances between the component and this layer. */
  readonly keptOverrides: readonly KeptLayerOverrides[];
  /** Whether the resolved instance overrides anything deeper on this path. */
  readonly overridesBelow: boolean;
  /** The component whose variant holds this layer's source. */
  readonly enclosingComponent: ComponentNodeAddress;
  /** Actual selected source for this occurrence, including component-property swaps. */
  readonly activeVariant?: BaseNode;
  readonly componentSourcePageId?: string;
  /** Stable occurrence-local key; avoids rebuilding full path prefixes. */
  readonly occurrenceKey: number;
  readonly occurrenceParentKey: number;
}

/** The same layer where one instance puts it. */
export interface ResolvedInstanceLayerTarget
  extends ResolvedSceneTarget, InstanceOccurrenceLayer {
  readonly node: BaseNode;
  readonly sourceNode: BaseNode;
  readonly clipAncestor: ResolvedClipLink | null;
}

/**
 * The laid-out layers all instances of one kind have in common. Trees that
 * hold the same occurrence differ only in where their root stands and in the
 * root's own paint.
 */
export interface InstanceOccurrence {
  readonly layers: readonly InstanceOccurrenceLayer[];
}

export interface KeyedResolvedInstanceTree extends ResolvedInstanceTree {
  readonly occurrence: InstanceOccurrence;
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
  readonly visible: boolean;
}

interface ComponentScope extends ComponentScopeBase {
  readonly instanceWorld: Affine2D;
  readonly pathPrefix: PersistentLayerPath;
}

interface OverridePathNode {
  readonly direct: InstancePropertyOverride[];
  readonly children: Map<string, OverridePathNode>;
}

/** Where a layer path stands in the overrides one nested instance keeps. */
interface KeptOverridePath extends KeptLayerOverrides {
  readonly at: OverridePathNode;
}

const NO_OVERRIDES: readonly InstancePropertyOverride[] = [];
const NO_KEPT_OVERRIDES: readonly KeptLayerOverrides[] = [];

interface PersistentLayerPath {
  readonly key: number;
  readonly parent: PersistentLayerPath | null;
  readonly segment: ComponentLayerId | null;
  readonly length: number;
  /** The resolved instance's own overrides at and below this path. */
  readonly overrides: OverridePathNode | undefined;
  /**
   * The same for every instance nested around it, innermost first. `null` when
   * none has a say here, so a tree without them never builds or walks a list.
   */
  readonly kept: readonly KeptOverridePath[] | null;
}

/** A clip of the occurrence, found before anything has a place. */
interface OccurrenceClip {
  readonly parent: OccurrenceClip | null;
  readonly node: BaseNode;
  readonly ownerKey: number;
  /** Set where the variant of instance `ownerKey` clips, not that layer. */
  readonly variantAffine: Affine2D | null;
}

interface PersistentClipChain extends ResolvedClipLink {
  readonly parent: PersistentClipChain | null;
  readonly length: number;
  readonly ownerKey: number;
  readonly ownerKind: 'physical' | 'variant';
}

interface WalkComponentScope extends ComponentScopeBase {
  readonly pathPrefix: PersistentLayerPath;
  readonly clipChain: OccurrenceClip | null;
}

type ResolveContextInput = Pick<
  ResolveInstanceTreeInput,
  'pageId' | 'components' | 'instanceId' | 'projectLayoutNode'
>;

interface ResolveContext extends ResolveContextInput {
  readonly rootInstance: InstanceNode;
  readonly overridePaths: OverridePathNode;
  /** Indexed once per resolution: a component placed many times repeats the
   * instances inside it. Absent until one of them keeps an override. */
  keptOverridePaths?: Map<
    readonly InstancePropertyOverride[],
    OverridePathNode | null
  >;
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
  input: ResolveContextInput,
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
    key: 0,
    parent: null,
    segment: null,
    length: 0,
    overrides: context.overridePaths,
    kept: null,
  };
}

function appendPersistentPath(
  parent: PersistentLayerPath,
  segment: ComponentLayerId,
  key: number,
  control?: InstanceTreeWalkControl,
): PersistentLayerPath {
  return {
    key,
    parent,
    segment,
    length: parent.length + 1,
    overrides: parent.overrides?.children.get(segment),
    kept:
      parent.kept === null
        ? null
        : keptOverridesBelow(parent.kept, segment, control),
  };
}

function keptOverridesBelow(
  kept: readonly KeptOverridePath[],
  segment: ComponentLayerId,
  control: InstanceTreeWalkControl | undefined,
): readonly KeptOverridePath[] | null {
  control?.allocate(kept.length);
  let below: KeptOverridePath[] | null = null;
  for (const { ownerKey, at } of kept) {
    const child = at.children.get(segment);
    if (child === undefined) continue;
    control?.allocate(child.direct.length);
    (below ??= []).push({ ownerKey, direct: child.direct, at: child });
  }
  return below;
}

/**
 * The path a nested instance's own layers continue from. The overrides it
 * keeps on them join as the innermost: every instance around it, and the
 * resolved one last, applies on top.
 */
function nestedScopePath(
  context: ResolveContext,
  path: PersistentLayerPath,
  nested: InstanceNode,
  control?: InstanceTreeWalkControl,
): PersistentLayerPath {
  const own = nested.components.instanceOverrides?.properties;
  if (own === undefined || own.length === 0) return path;
  const indexed = (context.keptOverridePaths ??= new Map());
  let at = indexed.get(own);
  if (at === undefined) {
    // The wrapper already carries its own appearance. Only the variant
    // body and descendant overrides need an index for the nested walk.
    control?.preflight(own.length);
    at = own.some(
      (entry) => entry.layerPath.length > 0 || appliesToInstanceBody(entry),
    )
      ? indexOverridePaths(own, control)
      : null;
    indexed.set(own, at);
  }
  if (at === null) return path;
  const outer = path.kept ?? [];
  control?.allocate(2 + outer.length + at.direct.length);
  return {
    ...path,
    kept: [{ ownerKey: path.key, direct: at.direct, at }, ...outer],
  };
}

/** Vertices that count as one unit of walk work. They grow with what somebody
 * drew, not with how instances multiply, which is what the limit refuses. */
const VERTICES_PER_WORK_UNIT = 64;

/**
 * A layer's own vertices, resized with it: an occurrence can stand at another
 * size than its source, by an override or by the layout around it.
 */
function withOccurrenceGeometry(
  source: BaseNode,
  node: BaseNode,
  control?: InstanceTreeWalkControl,
): BaseNode {
  const { path, points, transform } = node.components;
  const authored = source.components.transform;
  if (
    (path === undefined && points === undefined) ||
    (transform.width === authored.width && transform.height === authored.height)
  )
    return node;
  let vertices = points?.points.length ?? 0;
  for (const subPath of path?.subPaths ?? [])
    vertices += subPath.vertices.length;
  control?.allocate(1 + Math.ceil(vertices / VERTICES_PER_WORK_UNIT));
  return withGeometryAtItsSize(node, source);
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
 * What the scene around an instance gives it: its parent's Flex layout, the
 * parent's world affine and the axes the parent sizes. Nothing else of the
 * parent or the ancestors.
 */
interface InstancePlacement {
  readonly parentLayout: FlexLayout | null;
  readonly parentWorld: Affine2D | null;
  readonly owned: ParentOwnedAxes;
}

const OWNS_ITS_SIZE: ParentOwnedAxes = { horizontal: false, vertical: false };

function placementOf(
  graph: InstanceTreeGraph,
  root: InstanceNode,
): InstancePlacement {
  if (root.parentId === null)
    return { parentLayout: null, parentWorld: null, owned: OWNS_ITS_SIZE };
  const layout = graph.getNode(root.parentId)?.components.children?.flexLayout;
  const sizing =
    layout === undefined ? undefined : root.components.layoutChild?.sizing;
  return {
    parentLayout: layout ?? null,
    parentWorld: nodeWorldAffine(graph, root.parentId),
    owned: {
      horizontal: sizing?.horizontal === 'fill',
      vertical: sizing?.vertical === 'fill',
    },
  };
}

function applyParentOwnedSize(
  owned: ParentOwnedAxes,
  concrete: InstanceNode,
  effective: InstanceNode,
): InstanceNode {
  if (!owned.horizontal && !owned.vertical) return effective;
  const transform = { ...effective.components.transform };
  if (owned.horizontal) transform.width = concrete.components.transform.width;
  if (owned.vertical) transform.height = concrete.components.transform.height;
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

function withVisibility<Node extends BaseNode>(
  node: Node,
  visible: boolean,
): Node {
  if (node.components.appearance.visible === visible) return node;
  return {
    ...node,
    components: {
      ...node.components,
      appearance: { ...node.components.appearance, visible },
    },
  };
}

/**
 * One layer's overrides, from the innermost enclosing instance outward. Each
 * instance changes what the ones inside it left, so the outermost wins per
 * property and the others keep showing wherever it says nothing.
 */
function applyEnclosingOverrides(
  node: BaseNode,
  path: PersistentLayerPath,
  parentVisible: boolean,
  select?: (override: InstancePropertyOverride) => boolean,
): BaseNode {
  let effective = node;
  if (path.kept !== null) {
    for (const { direct } of path.kept)
      effective = materializeInstancePropertyOverrideList(
        effective,
        direct,
        select,
      );
    // An instance inside the component cannot show a layer of a hidden parent.
    if (!parentVisible) effective = withVisibility(effective, false);
  }
  return materializeInstancePropertyOverrideList(
    effective,
    path.overrides?.direct ?? NO_OVERRIDES,
    select,
  );
}

/**
 * What an occurrence shows: its source layer, then the component properties
 * bound to it (`boundVisible`, `boundText`), then the overrides of each
 * instance around it.
 */
function effectiveNode(
  context: ResolveContext,
  referencePageId: string,
  source: BaseNode,
  path: PersistentLayerPath,
  parentVisible: boolean,
  boundVisible: boolean | undefined,
  boundText: string | null,
): BaseNode {
  // Component TEXT is occurrence-owned just like component visibility. Apply
  // it before normalized layer overrides so an explicit text-field override at
  // this path retains the canonical last-writer precedence.
  const withBoundText =
    boundText === null
      ? source
      : materializePropertyOverrideOnNode(
          source,
          { kind: 'text-field', field: 'content' },
          { kind: 'value', value: boundText },
        );
  const nested = instanceNode(withBoundText);
  // Select the source before inheriting its size and layout.
  const own =
    nested === undefined
      ? withBoundText
      : resolveEffectiveInstanceRoot({
          pageId: referencePageId,
          components: context.components,
          rootInstance: applyEnclosingOverrides(
            nested,
            path,
            parentVisible,
            isConcreteInstanceSourceProperty,
          ) as InstanceNode,
        }).node;
  // What the nested instance keeps on itself is the layer: a bound property,
  // a hidden parent and the instances around it still decide over it.
  return applyEnclosingOverrides(
    withVisibility(
      own,
      parentVisible && (boundVisible ?? own.components.appearance.visible),
    ),
    path,
    parentVisible,
    source.components.componentVariant && appliesToInstanceBody,
  );
}

/** Whether anything inside the component changes this layer before the
 * resolved instance does. */
function changedInsideComponent(
  source: BaseNode,
  path: PersistentLayerPath,
  boundText: string | null,
): boolean {
  return (
    boundText !== null ||
    path.kept !== null ||
    (source.components.instanceOverrides?.properties.length ?? 0) > 0
  );
}

/** The same path without the resolved instance's own overrides. */
function withoutOwnOverrides(path: PersistentLayerPath): PersistentLayerPath {
  return { ...path, overrides: undefined };
}

export interface ResolveEffectiveInstanceRootInput {
  readonly pageId: string;
  readonly components: ComponentIndexReader;
  readonly rootInstance: InstanceNode;
}

export interface EffectiveInstanceRoot {
  readonly node: InstanceNode;
  readonly source: ResolvedComponentSet | undefined;
  readonly variant: BaseNode | undefined;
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
  return { source, variant, node };
}

function rootWorldAffine(
  parentWorld: Affine2D | null,
  root: BaseNode,
): Affine2D {
  const local = nodeLocalAffine(root);
  return parentWorld === null ? local : concatAffine(parentWorld, local);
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
  inheritedNode: BaseNode | undefined,
  layerPath: ComponentLayerPath,
  worldAffine: Affine2D,
  clipChain: readonly ResolvedClipRegion[],
): ResolvedSceneTarget {
  return {
    target: layerTarget(rootInstance.id, layerPath),
    node,
    sourceNode: source,
    inheritedNode,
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
  const placement = placementOf(input.graph, sourceRoot);
  const effectiveRoot = applyParentOwnedSize(placement.owned, sourceRoot, node);
  if (!source) return () => undefined;
  const rootScope: ComponentScope = {
    ownerInstance: instanceNode(effectiveRoot)!,
    source,
    variantId: rootInstance.components.instance.variantId,
    instanceWorld: rootWorldAffine(placement.parentWorld, effectiveRoot),
    pathPrefix: rootPersistentPath(context),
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
 * it are still active. Within one query the suffix fixes every override of the resolved
 * instance; membership depends only on the selected variant, its owner's component
 * property values and the overrides the instances around it keep (swaps). */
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
  const keptIds = new Map<OverridePathNode, number>();
  const keptId = ({ at }: KeptOverridePath) => {
    const id = keptIds.get(at) ?? keptIds.size;
    keptIds.set(at, id);
    return id;
  };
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
      scope.pathPrefix.kept?.map(keptId),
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
  const referencePageId = scope.source.address.pageId;
  let path = scope.pathPrefix;
  let world = scope.instanceWorld;
  let visible = scope.visible;
  let targetNode: BaseNode | undefined;
  let inheritedNode: BaseNode | undefined;
  for (const source of chain) {
    const isVariant = source.id === variant.id;
    const logicalId = source.components.componentLayer?.id;
    if (!isVariant && logicalId !== undefined)
      path = appendPersistentPath(path, logicalId, path.key + 1);
    const boundVisible = isVariant
      ? undefined
      : resolveBoundVisibility(source, scope.ownerInstance, definitions);
    const boundText = isVariant
      ? null
      : resolveTextOverride(scope.ownerInstance, source, definitions);
    const effective = effectiveNode(
      context,
      referencePageId,
      source,
      path,
      visible,
      boundVisible,
      boundText,
    );
    if (
      source.id === found.source.id &&
      found.consumed === remaining.length &&
      changedInsideComponent(source, path, boundText)
    )
      inheritedNode = path.overrides?.direct.length
        ? effectiveNode(
            context,
            referencePageId,
            source,
            withoutOwnOverrides(path),
            visible,
            boundVisible,
            boundText,
          )
        : effective;
    world = concatAffine(
      world,
      isVariant ? instanceContentAffine(variant) : nodeLocalAffine(effective),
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
      withOccurrenceGeometry(found.source, targetNode),
      inheritedNode,
      materializePersistentPath(path),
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
  const clip = clipRegion(targetNode, world);
  if (clip) clips.push(clip);
  return {
    ownerInstance: nested,
    source: nestedSource.source,
    variantId: nestedSource.variantId,
    instanceWorld: world,
    pathPrefix: nestedScopePath(context, path, nested),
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
  /** The variant's own affine while these are its direct children. */
  readonly variantAffine: Affine2D | null;
  readonly parentVisible: boolean;
  readonly parentClips: OccurrenceClip | null;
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
  readonly inheritedNode: BaseNode | undefined;
  readonly enclosingComponent: ComponentNodeAddress;
  /** Active variant selected for this instance occurrence, including swaps. */
  readonly activeVariant?: BaseNode;
  readonly componentSourcePageId?: string;
  /** Set for a layer directly in a variant, which stands between it and the
   * instance it belongs to. */
  readonly variantAffine: Affine2D | null;
  readonly clipChain: OccurrenceClip | null;
}

function appendClip(
  parent: OccurrenceClip | null,
  node: BaseNode,
  ownerKey: number,
  variantAffine: Affine2D | null,
): OccurrenceClip | null {
  return node.components.children?.clipContent
    ? { parent, node, ownerKey, variantAffine }
    : parent;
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
      const variantAffine = instanceContentAffine(variant);
      const effectiveVariant = effectiveNode(
        context,
        scope.source.address.pageId,
        variant,
        scope.pathPrefix,
        scope.visible,
        undefined,
        null,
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
      const clips = appendClip(
        scope.clipChain,
        effectiveVariant,
        scope.pathPrefix.key,
        variantAffine,
      );
      const childIds = scope.source.scene.getChildIds(variant.id);
      control?.preflight(childIds.length);
      stack.push({ kind: 'leave-variant', variantKey, physicalKey });
      stack.push({
        kind: 'children',
        scope,
        parentPath: scope.pathPrefix,
        variantAffine,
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
      control,
    );
    nextPathKey += 1;
    const referencePageId = frame.scope.source.address.pageId;
    const boundVisible = resolveBoundVisibility(
      source,
      frame.scope.ownerInstance,
      definitions,
    );
    const boundText = resolveTextOverride(
      frame.scope.ownerInstance,
      source,
      definitions,
    );
    const effective = effectiveNode(
      context,
      referencePageId,
      source,
      layerPath,
      frame.parentVisible,
      boundVisible,
      boundText,
    );
    let inheritedNode: BaseNode | undefined;
    if (changedInsideComponent(source, layerPath, boundText)) {
      inheritedNode = effective;
      if (layerPath.overrides?.direct.length) {
        control?.allocate(1);
        inheritedNode = effectiveNode(
          context,
          referencePageId,
          source,
          withoutOwnOverrides(layerPath),
          frame.parentVisible,
          boundVisible,
          boundText,
        );
      }
    }
    const node =
      context.projectLayoutNode?.(
        effective,
        layerPath.key,
        source,
        context.instanceId,
      ) ?? effective;
    const nested = instanceNode(node);
    const nestedSource = nested
      ? nestedComponentScope(
          context,
          referencePageId,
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
      inheritedNode,
      enclosingComponent: frame.scope.source.address,
      activeVariant,
      componentSourcePageId: nestedSource?.source.address.pageId,
      variantAffine: frame.variantAffine,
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
    const childClips = appendClip(
      frame.parentClips,
      resolved.node,
      layerPath.key,
      null,
    );
    if (nested) {
      if (nestedSource !== undefined) {
        stack.push({
          kind: 'scope',
          scope: {
            ownerInstance: nested,
            source: nestedSource.source,
            variantId: nestedSource.variantId,
            pathPrefix: nestedScopePath(context, layerPath, nested, control),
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
      variantAffine: null,
      parentVisible: effectiveVisible,
      parentClips: childClips,
      childIds,
      nextChild: 0,
    });
  }
}

/** The laid-out layers of one kind, with what placing them needs. */
interface SettledOccurrence extends InstanceOccurrence {
  readonly layers: readonly SettledLayer[];
  /** The box the layers give the root, `null` where they leave it as it is. */
  readonly rootBox: TransformComponent | null;
}

interface SettledLayer extends WalkedInstanceLayer, InstanceOccurrenceLayer {
  /** The layer before its container placed it; `node` is what it became. */
  readonly walkedNode: BaseNode;
}

/** Resolve current Flex for a virtual occurrence without persisting derived overrides. */
function settleOccurrence(
  root: InstanceNode,
  walked: readonly WalkedInstanceLayer[],
  control: InstanceTreeWalkControl | undefined,
  parentLayout: FlexLayout | null,
): SettledOccurrence | undefined {
  const entryCount = walked.length + 1;
  // Nodes, adjacency, original/projected worlds, and clip lookup maps are all
  // linear in the occurrence. Charge them before constructing adapters.
  control?.preflight(entryCount * 6);
  control?.allocate(entryCount * 6);
  const entries = [
    { key: 0, parentKey: null, node: root as BaseNode },
    ...walked.map((layer) => ({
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
  const unsettledRoot = nodes.get(0)!;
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

  const layers = walked.map((layer): SettledLayer => {
    const { path } = layer;
    const settledNode = withOccurrenceGeometry(
      layer.sourceNode,
      nodes.get(path.key)!,
      control,
    );
    return {
      ...layer,
      walkedNode: layer.node,
      node: {
        ...settledNode,
        id: layer.node.id,
        parentId: layer.node.parentId,
      },
      directOverrides: path.overrides?.direct ?? NO_OVERRIDES,
      keptOverrides: path.kept ?? NO_KEPT_OVERRIDES,
      overridesBelow: (path.overrides?.children.size ?? 0) > 0,
      occurrenceKey: path.key,
      occurrenceParentKey: path.parent?.key ?? 0,
    };
  });
  chargeClips(layers, control);
  const settledRoot = nodes.get(0)!;
  return {
    layers,
    rootBox:
      settledRoot === unsettledRoot ? null : settledRoot.components.transform,
  };
}

/** Admit one placed clip per clip of the occurrence. */
function chargeClips(
  layers: readonly SettledLayer[],
  control: InstanceTreeWalkControl | undefined,
): void {
  if (control === undefined) return;
  const charged = new Set<OccurrenceClip>();
  for (const { clipChain } of layers)
    for (
      let clip = clipChain;
      clip !== null && !charged.has(clip);
      clip = clip.parent
    ) {
      charged.add(clip);
      control.preflight(2);
      control.visit();
      control.allocate(1);
    }
}

/** Lay out the layers every instance of `kind` has. */
function walkKind(
  kind: InstanceKind,
  input: Omit<ResolveContextInput, 'pageId'>,
  control: InstanceTreeWalkControl | undefined,
  pruneHidden: boolean,
): SettledOccurrence | undefined {
  const context = resolveContext(
    { ...input, pageId: kind.pageId },
    kind.root,
    control,
  );
  const { source, node } = resolveEffectiveInstanceRoot({
    pageId: context.pageId,
    components: context.components,
    rootInstance: kind.root,
  });
  const root = applyParentOwnedSize(kind.ownedByParent, kind.root, node);
  const walked: WalkedInstanceLayer[] = [];
  if (source !== undefined) {
    walkComponentScopes(
      context,
      {
        ownerInstance: root,
        source,
        variantId: kind.root.components.instance.variantId,
        pathPrefix: rootPersistentPath(context),
        visible: root.components.appearance.visible,
        clipChain: null,
      },
      walked,
      control,
      pruneHidden,
    );
  }
  return settleOccurrence(root, walked, control, kind.parentLayout);
}

/** One instance as its own tree shows it, before its layers are known. */
interface RootedInstance {
  readonly source: InstanceNode;
  readonly instance: InstanceNode;
  /** With the component's fields and its own changes, not yet laid out. */
  readonly effective: InstanceNode;
  readonly variant: BaseNode | undefined;
  readonly placement: InstancePlacement;
}

function rootInstanceOf(
  input: ResolveInstanceTreeInput,
  source: InstanceNode,
  placement: InstancePlacement,
): RootedInstance {
  const instance = projectInstanceRoot(source, input.projection);
  const { node, variant } = resolveEffectiveInstanceRoot({
    pageId: input.pageId,
    components: input.components,
    rootInstance: instance,
  });
  return {
    source,
    instance,
    effective: applyParentOwnedSize(placement.owned, source, node),
    variant,
    placement,
  };
}

function kindOfRooted(pageId: string, rooted: RootedInstance): InstanceKind {
  return instanceKindOf({
    pageId,
    root: rooted.instance,
    hasVariant: rooted.variant !== undefined,
    ownedByParent: rooted.placement.owned,
    parentLayout: rooted.placement.parentLayout,
  });
}

/** An instance's root as its layers left it, and where it stands. */
interface PlacedRoot {
  readonly node: InstanceNode;
  readonly world: Affine2D;
  /** Where the root stood before its layers resized it. */
  readonly unsettledWorld: Affine2D;
}

function placeRoot(
  rooted: RootedInstance,
  rootBox: TransformComponent | null,
): PlacedRoot {
  const { effective, placement } = rooted;
  const own = effective.components.transform;
  const node = {
    ...effective,
    components: {
      ...effective.components,
      transform:
        rootBox === null
          ? { ...own }
          : // A layout keeps the place and prints no negative zero.
            { ...own, ...rootBox, x: own.x + 0, y: own.y + 0 },
    },
  };
  const unsettledWorld = rootWorldAffine(placement.parentWorld, effective);
  const parentWorld = concatAffine(
    unsettledWorld,
    invertAffine(nodeLocalAffine(effective)),
  );
  return {
    node,
    world: concatAffine(parentWorld, nodeLocalAffine(node)),
    unsettledWorld,
  };
}

/**
 * Where a node stands once its parent moved from `parentBefore` to
 * `parentAfter` and its own box changed. What stood between the two (the
 * active variant of an instance, nested ones included) stays between them:
 * rebuilding as only parent * local would silently discard it.
 */
function carriedWorld(
  parentBefore: Affine2D,
  parentAfter: Affine2D,
  worldBefore: Affine2D,
  before: BaseNode,
  after: BaseNode,
): Affine2D {
  const between = concatAffine(
    concatAffine(invertAffine(parentBefore), worldBefore),
    invertAffine(nodeLocalAffine(before)),
  );
  return concatAffine(
    concatAffine(parentAfter, between),
    nodeLocalAffine(after),
  );
}

/** An occurrence's nodes where one instance puts them, by occurrence key. */
interface PlacedOccurrence {
  world(occurrenceKey: number): Affine2D;
  clips(clip: OccurrenceClip | null): PersistentClipChain | null;
}

function placeOccurrence(
  occurrence: SettledOccurrence,
  root: PlacedRoot,
): PlacedOccurrence {
  const worldsBefore = new Map<number, Affine2D>([[0, root.unsettledWorld]]);
  const worlds = new Map<number, Affine2D>([[0, root.world]]);
  const nodes = new Map<number, BaseNode>([[0, root.node]]);
  for (const layer of occurrence.layers) {
    const { occurrenceKey, occurrenceParentKey, walkedNode, node } = layer;
    const parentBefore = worldsBefore.get(occurrenceParentKey)!;
    const before = concatAffine(
      layer.variantAffine === null
        ? parentBefore
        : concatAffine(parentBefore, layer.variantAffine),
      nodeLocalAffine(walkedNode),
    );
    worldsBefore.set(occurrenceKey, before);
    worlds.set(
      occurrenceKey,
      carriedWorld(
        parentBefore,
        worlds.get(occurrenceParentKey)!,
        before,
        walkedNode,
        node,
      ),
    );
    nodes.set(occurrenceKey, node);
  }
  const clipOf = (clip: OccurrenceClip): ResolvedClipRegion => {
    const owner = nodes.get(clip.ownerKey)!;
    const ownerWorld = worlds.get(clip.ownerKey)!;
    if (clip.variantAffine === null)
      return { node: owner, worldAffine: ownerWorld };
    // The variant clips at the size its instance was laid out at.
    const { width, height } = owner.components.transform;
    const node = {
      ...clip.node,
      components: {
        ...clip.node.components,
        transform: { ...clip.node.components.transform, width, height },
      },
    };
    const ownerBefore = worldsBefore.get(clip.ownerKey)!;
    return {
      node,
      worldAffine: carriedWorld(
        ownerBefore,
        ownerWorld,
        concatAffine(ownerBefore, clip.variantAffine),
        clip.node,
        node,
      ),
    };
  };
  const chains = new Map<OccurrenceClip, PersistentClipChain>();
  return {
    world: (occurrenceKey) => worlds.get(occurrenceKey)!,
    clips(innermost) {
      const pending: OccurrenceClip[] = [];
      let clip = innermost;
      while (clip !== null && !chains.has(clip)) {
        pending.push(clip);
        clip = clip.parent;
      }
      let chain = clip === null ? null : chains.get(clip)!;
      while (pending.length > 0) {
        const next = pending.pop()!;
        chain = {
          parent: chain,
          clip: clipOf(next),
          length: (chain?.length ?? 0) + 1,
          ownerKey: next.ownerKey,
          ownerKind: next.variantAffine === null ? 'physical' : 'variant',
        };
        chains.set(next, chain);
      }
      return chain;
    },
  };
}

/** The tree one instance shows: its kind's layers where it stands. */
function treeOf(
  occurrence: SettledOccurrence,
  rooted: RootedInstance,
): KeyedResolvedInstanceTree {
  const { source, instance, variant } = rooted;
  const placedRoot = placeRoot(rooted, occurrence.rootBox);
  const root: ResolvedSceneTarget = {
    target: nodeSceneTarget(instance.id),
    node: placedRoot.node,
    activeVariant: variant,
    sourceNode: source,
    rootInstance: instance,
    layerPath: [],
    parentTarget:
      instance.parentId === null ? null : nodeSceneTarget(instance.parentId),
    worldAffine: placedRoot.world,
    clipChain: [],
  };
  // Most readers of many instances want only the root's box, or the layers of
  // the kind. The instance's own layers are placed for the first who asks.
  let layers: readonly ResolvedInstanceLayerTarget[] | undefined;
  // This immutable projection owns its linear-size edge index. Paint-only
  // consumers never request it.
  let hierarchy: InstanceTreeHierarchy | undefined;
  return {
    root,
    occurrence,
    get layers() {
      return (layers ??= placedLayerTargets(occurrence, root, placedRoot));
    },
    get hierarchy() {
      return (hierarchy ??= new InstanceTreeHierarchy(root, this.layers));
    },
  };
}

function placedLayerTargets(
  occurrence: SettledOccurrence,
  root: ResolvedSceneTarget,
  placedRoot: PlacedRoot,
): readonly ResolvedInstanceLayerTarget[] {
  const placed = placeOccurrence(occurrence, placedRoot);
  // Selection paths and clip chains are persistent during the walk. Materialize
  // only those arrays a consumer reads. Each immutable link owns one result.
  const paths = new WeakMap<PersistentLayerPath, ComponentLayerPath>();
  const clips = new WeakMap<
    PersistentClipChain,
    readonly ResolvedClipRegion[]
  >();
  const emptyClips: readonly ResolvedClipRegion[] = [];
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
  const instanceId = root.rootInstance!.id;
  const targetFor = (path: PersistentLayerPath) => ({
    kind: 'instance-layer' as const,
    instanceId,
    get layerPath() {
      return readPath(path);
    },
  });
  return occurrence.layers.map(
    ({
      path,
      clipChain,
      node,
      sourceNode,
      inheritedNode,
      activeVariant,
      componentSourcePageId,
      enclosingComponent,
      directOverrides,
      keptOverrides,
      overridesBelow,
      occurrenceKey,
      occurrenceParentKey,
    }) => {
      const clipAncestor = placed.clips(clipChain);
      return {
        target: targetFor(path),
        node,
        sourceNode,
        inheritedNode,
        rootInstance: root.rootInstance,
        get layerPath() {
          return readPath(path);
        },
        parentTarget: path.parent?.length
          ? targetFor(path.parent)
          : root.target,
        worldAffine: placed.world(occurrenceKey),
        clipAncestor,
        get clipChain() {
          return readClips(clipAncestor);
        },
        activeVariant,
        componentSourcePageId,
        directOverrides,
        keptOverrides,
        overridesBelow,
        enclosingComponent,
        occurrenceKey,
        occurrenceParentKey,
      };
    },
  );
}

/** Build the requested instance subtree with a reasoned fail-closed result. */
export function resolveInstanceTreeResult(
  input: ResolveInstanceTreeInput,
): ResolveInstanceTreeResult {
  const source = instanceNode(input.graph.getNode(input.instanceId));
  if (source === undefined) return { status: 'unavailable' };
  try {
    return resolveRememberedTree(input, source);
  } catch (error) {
    if (error instanceof InstanceTreeProjectionRejected)
      return { status: 'rejected' };
    throw error;
  }
}

function resolveRememberedTree(
  input: ResolveInstanceTreeInput,
  source: InstanceNode,
): ResolveInstanceTreeResult {
  const { pageId, instanceId, graph } = input;
  const read = { ...input, components: walkComponentReader(input.components) };
  const placement = placementOf(graph, source);
  const omitsRepeated = input.repeatedComponents === 'omit';
  // A projected switch is a question about a state no view holds, and a tree
  // with repeated components left out is not the one the other readers share.
  const pass =
    input.projection === undefined && !omitsRepeated ? input.memo : undefined;
  const keepsPlaced = pass?.read() ?? false;
  const ownRead = {
    pageId,
    root: source,
    parentLayout: placement.parentLayout,
    parentWorld: placement.parentWorld,
  };
  // Reused layers charge the work their walk would, and are admitted as it
  // would be.
  const admit = ({ peak, charged }: { peak: number; charged: number }) => {
    const control = defaultInstanceTreeWalkControl(input.workBudget);
    control.preflight(peak);
    control.allocate(charged);
  };
  const placed = pass?.memo.placed(instanceId, ownRead, input, read.components);
  if (placed !== undefined) {
    admit(placed.entry);
    return placed.result;
  }

  const rooted = rootInstanceOf(read, source, placement);
  const kind = kindOfRooted(pageId, rooted);
  const key = pass === undefined ? null : instanceKindKey(kind);
  let entry =
    key === null
      ? undefined
      : pass?.memo.lookup(key, instanceId, input, read.components);
  let occurrence: SettledOccurrence | undefined;
  if (entry !== undefined) {
    admit(entry);
    occurrence = entry.occurrence as SettledOccurrence;
  } else {
    const recorded = pass?.walk() ? recordInstanceTreeReads(read) : undefined;
    const meter = { charged: 0, peak: 0 };
    const walkControl = defaultInstanceTreeWalkControl(input.workBudget);
    const control = meteredControl(
      omitsRepeated ? { ...walkControl, cycle: () => {} } : walkControl,
      meter,
    );
    occurrence = walkKind(kind, recorded?.input ?? read, control, false);
    if (occurrence === undefined) return { status: 'rejected' };
    control.allocate(occurrence.layers.length * 2 + 1);
    if (recorded !== undefined)
      entry = pass!.memo.store(
        key,
        instanceId,
        input,
        { occurrence, ...meter },
        recorded.recording,
      );
  }
  const result: ResolveInstanceTreeResult = {
    status: 'resolved',
    tree: treeOf(occurrence, rooted),
  };
  if (keepsPlaced && entry !== undefined)
    pass!.memo.place(instanceId, { read: ownRead, entry, result });
  return result;
}

interface InstanceTreeWorkMeter {
  charged: number;
  peak: number;
}

function meteredControl(
  control: InstanceTreeWalkControl,
  meter: InstanceTreeWorkMeter,
): InstanceTreeWalkControl {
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
  const source = instanceNode(input.graph.getNode(input.instanceId));
  if (source === undefined) return undefined;
  const read = { ...input, components: walkComponentReader(input.components) };
  const rooted = rootInstanceOf(read, source, placementOf(input.graph, source));
  const occurrence = walkKind(
    kindOfRooted(input.pageId, rooted),
    read,
    control,
    true,
  );
  if (occurrence === undefined) return undefined;
  control.allocate(occurrence.layers.length + 1);
  const root = placeRoot(rooted, occurrence.rootBox);
  const placed = placeOccurrence(occurrence, root);
  return {
    root: {
      key: 0,
      parentKey: null,
      node: root.node,
      sourceNode: source,
      activeVariant: rooted.variant,
      worldAffine: root.world,
    },
    layers: occurrence.layers.map((layer) => ({
      key: layer.occurrenceKey,
      parentKey: layer.occurrenceParentKey,
      node: layer.node,
      sourceNode: layer.sourceNode,
      activeVariant: layer.activeVariant,
      worldAffine: placed.world(layer.occurrenceKey),
    })),
  };
}
