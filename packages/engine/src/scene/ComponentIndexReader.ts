import type { BaseNode, NodeComponents, NodeId } from '../nodes/types';
import type { ComponentLayerPath } from './componentIdentity';

/** A concrete node address in a multi-page workspace. */
export interface ComponentNodeAddress {
  readonly pageId: string;
  readonly nodeId: NodeId;
}

/** Collision-safe stable identity for one page-qualified component source. */
export function componentNodeAddressKey(address: ComponentNodeAddress): string {
  return JSON.stringify([address.pageId, address.nodeId]);
}

/** A variant address is always qualified by its owning component set. */
export interface ComponentVariantAddress {
  readonly pageId: string;
  readonly componentSetId: NodeId;
  readonly variantId: NodeId;
}

/** One logical source layer inside a concrete variant. */
export interface ComponentLayerAddress extends ComponentVariantAddress {
  readonly layerPath: ComponentLayerPath;
}

export type AlternateVariantLayers = (
  path: ComponentLayerPath,
) => Iterable<BaseNode>;

/** Read-only hierarchy of the page that owns one resolved component source. */
export interface ComponentSourceScene {
  getNode(nodeId: NodeId): BaseNode | undefined;
  getChildIds(parentId: NodeId): readonly NodeId[];
  getChildren(parentId: NodeId): readonly BaseNode[];
  getDescendants(rootId: NodeId): readonly BaseNode[];
}

/** A component source after a raw instance reference has been page-qualified. */
export interface ResolvedComponentSet {
  readonly address: ComponentNodeAddress;
  readonly node: BaseNode;
  readonly scene: ComponentSourceScene;
}

/** The component-source lookup available on a workspace page graph. */
export interface PageComponentSources {
  readonly pageId: string;
  resolveComponentSet(
    reference: ComponentNodeAddress,
  ): ResolvedComponentSet | undefined;
}

/**
 * Minimal live component index consumed by Engine target resolution.
 *
 * Workspace may expose additional cross-page discovery APIs, but Engine only
 * depends on these exact lookups. Every key carries page context; a logical
 * layer id is never treated as globally unique.
 */
export interface ComponentIndexReader {
  /** Changes whenever the index's answers can change, including edits on another page. */
  getRevision?(): number;
  /**
   * Resolve a raw component-set id relative to the page that contains the
   * reference. Implementations prefer that page and otherwise resolve only an
   * unambiguous source. The returned address remains explicit for every
   * subsequent exact lookup.
   */
  resolveComponentSet(
    reference: ComponentNodeAddress,
  ): ResolvedComponentSet | undefined;
  getComponentSet(address: ComponentNodeAddress): BaseNode | undefined;
  getVariant(address: ComponentVariantAddress): BaseNode | undefined;
  getVariantLayer(address: ComponentLayerAddress): BaseNode | undefined;
  /** Only variants with shared paths supply other physical candidates. */
  alternateVariantLayers?(
    address: ComponentVariantAddress,
  ): AlternateVariantLayers | undefined;
  getInstances(
    componentSet: ComponentNodeAddress,
  ): readonly ComponentNodeAddress[];
  /** The component sets these instances sit in, each on its instance's page. */
  getEnclosingComponentSets?(
    instances: readonly ComponentNodeAddress[],
  ): readonly ComponentNodeAddress[];
}

/** Page-qualified source changes observed by renderer-side dependency mirrors. */
export interface ComponentIndexChange {
  readonly pageId: string;
  /** Omitted when the complete page index was rebuilt or removed. */
  readonly nodeIds?: ReadonlySet<NodeId>;
  /**
   * Per id of `nodeIds`, the components that changed, where nothing else of
   * the layer did. An id not listed changed as a whole.
   */
  readonly touched?: ReadonlyMap<NodeId, ReadonlySet<keyof NodeComponents>>;
  /** Source sets whose dependent instances may have changed effectively. */
  readonly componentSetIds: ReadonlySet<NodeId>;
  /**
   * Exact consumers where the reverse lookup by `pageId` cannot find them: a
   * removed page's, captured before the removal, and those of a component that
   * moved to another page, which show it there by now. Ordinary source edits
   * omit this and readers resolve the live reverse index.
   */
  readonly dependentInstances?: readonly ComponentNodeAddress[];
}

/** Optional live capability kept separate from Engine's read-only lookup API. */
export interface ComponentIndexChangeSource {
  subscribeComponentIndex(
    listener: (change: ComponentIndexChange) => void,
  ): () => void;
}

/** Resolve the exact consumers affected by an index change, including removals. */
export function componentIndexChangeInstances(
  reader: ComponentIndexReader,
  change: ComponentIndexChange,
): readonly ComponentNodeAddress[] {
  return (
    change.dependentInstances ??
    [...change.componentSetIds].flatMap((componentSetId) =>
      reader.getInstances({ pageId: change.pageId, nodeId: componentSetId }),
    )
  );
}

export function isComponentIndexChangeSource(
  reader: ComponentIndexReader,
): reader is ComponentIndexReader & ComponentIndexChangeSource {
  return (
    'subscribeComponentIndex' in reader &&
    typeof reader.subscribeComponentIndex === 'function'
  );
}
