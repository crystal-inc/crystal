import type { BaseNode, NodeComponents, NodeId } from '../nodes/types';
import type { LayeredMap } from '../collections/LayeredMap';

export type LocalSceneComponentPatch = {
  [K in keyof NodeComponents]?: NonNullable<NodeComponents[K]> extends object
    ? Partial<NonNullable<NodeComponents[K]>>
    : NonNullable<NodeComponents[K]>;
};

export interface LocalSceneChildEntry {
  readonly id: NodeId;
  readonly index: string;
  readonly node: BaseNode;
}

export interface LocalSceneSize {
  readonly ghosts: number;
  readonly reparents: number;
  readonly overrides: number;
  readonly hidden: number;
  readonly reorders: number;
}

export type OverlayOwner = string | symbol;
export type LocalSceneOwnerRole = 'normal' | 'derived-background';
export interface LocalSceneOwnerOptions {
  readonly role: LocalSceneOwnerRole;
}
export interface LocalSceneReadOptions {
  readonly normalOnly: true;
}

export type LocalSceneChangeKind =
  | 'add-ghost'
  | 'remove'
  | 'override'
  | 'reparent'
  | 'reorder'
  | 'visibility'
  | 'batch'
  | 'release'
  | 'rebind'
  | 'canonical-remove';

export interface LocalSceneChange {
  readonly revision: number;
  readonly owner: OverlayOwner | null;
  readonly kind: LocalSceneChangeKind;
  readonly affectedIds: readonly NodeId[];
  /**
   * What an override wrote or released, for the affected ids nothing else
   * happened to: exactly these components can read differently. An id without
   * an entry changed as a whole.
   */
  readonly touched?: ReadonlyMap<NodeId, ReadonlySet<keyof NodeComponents>>;
}

export interface OwnedLocalScene {
  readonly owner: OverlayOwner;
  getEffectiveNode(id: NodeId): BaseNode | undefined;
  getEffectiveParent(id: NodeId): NodeId | null | undefined;
  isEmpty(): boolean;
  batch(action: () => void): void;
  addGhost(ghost: BaseNode, parentId: NodeId | null, index?: string): void;
  remove(id: NodeId): void;
  overrideNode(id: NodeId, patch: LocalSceneComponentPatch): void;
  /** Replace the complete sparse canonical-node patch; empty releases it. */
  replaceOverride(id: NodeId, patch: LocalSceneComponentPatch): void;
  releaseOverride(id: NodeId): void;
  reparent(id: NodeId, parentId: NodeId | null, index?: string): void;
  releaseReparent(id: NodeId): void;
  reorder(id: NodeId, index: string): void;
  releaseReorder(id: NodeId): void;
  setHidden(id: NodeId, hidden: boolean): void;
  clear(): void;
}

export interface LocalSceneView {
  forOwner(
    owner: OverlayOwner,
    options?: LocalSceneOwnerOptions,
  ): OwnedLocalScene;
  releaseOwner(owner: OverlayOwner): void;
  /** Stream the effective committed nodes and preview ghosts, once per ID. */
  getEffectiveNodes(): IterableIterator<BaseNode>;
  /**
   * The same nodes in the same order, keyed by id, as a map the caller owns.
   * A layer over the committed map: costs one read per node the overlay
   * touches, where the stream reads every node of the page through it.
   */
  getEffectiveNodeMap(): LayeredMap<NodeId, BaseNode>;
  /** Effective membership, counted from the backing page and its ghost/visibility changes. */
  getEffectiveNodeCount?(): number | undefined;
  /** Every id some owner claims a parent for. */
  reparentedIds(): IterableIterator<NodeId>;
  getEffectiveNode(id: NodeId): BaseNode | undefined;
  getEffectiveNodeExcluding(
    id: NodeId,
    owner: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): BaseNode | undefined;
  getEffectiveParent(id: NodeId): NodeId | null | undefined;
  getEffectiveParentExcluding(
    id: NodeId,
    owner: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): NodeId | null | undefined;
  getEffectiveChildEntries(
    parentId: NodeId | null,
  ): readonly LocalSceneChildEntry[];
  /** Child identities without materializing projected nodes or indices. */
  getEffectiveChildIds(parentId: NodeId | null): readonly NodeId[];
  getEffectiveChildrenExcluding(
    parentId: NodeId | null,
    owner: OverlayOwner,
  ): readonly NodeId[];
  /** Whether any preview remains; normalOnly excludes settled derived layout. */
  isEmpty(
    excludedOwner?: OverlayOwner,
    options?: LocalSceneReadOptions,
  ): boolean;
  size(): LocalSceneSize;
  subscribe(listener: (change: LocalSceneChange) => void): () => void;
}
