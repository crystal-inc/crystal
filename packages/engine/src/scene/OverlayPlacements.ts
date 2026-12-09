import { getOrCreateSet } from '../utils/collection';
import type { NodeId } from '../nodes/types';

/** One overlay owner's placements, addressable by child and by parent.
 * Equal fractional indices retain the original claim order, even after reparenting.
 */
export class OverlayPlacements<T> {
  private readonly claims = new Map<
    NodeId,
    { value: T; order: number; parent: NodeId | null }
  >();
  private readonly children = new Map<NodeId | null, Set<NodeId>>();
  // Only these buckets start a traversal. Adding or removing a parent moves
  // the whole bucket in O(1), including when its children arrived first.
  private readonly externalParents = new Set<NodeId | null>();
  private nextOrder = 0;

  private readonly parentOf: (value: T) => NodeId | null;

  constructor(parentOf: (value: T) => NodeId | null) {
    this.parentOf = parentOf;
  }

  get size() {
    return this.claims.size;
  }
  keys() {
    return this.claims.keys();
  }
  has(id: NodeId) {
    return this.claims.has(id);
  }
  get(id: NodeId) {
    return this.claims.get(id)?.value;
  }

  *roots(): IterableIterator<NodeId> {
    for (const parent of this.externalParents)
      yield* this.children.get(parent)!;
  }

  childrenOf(parent: NodeId | null): NodeId[] {
    const ids = this.children.get(parent);
    if (!ids) return [];
    return [...ids].sort(
      (a, b) => this.claims.get(a)!.order - this.claims.get(b)!.order,
    );
  }

  set(id: NodeId, value: T): void {
    const parent = this.parentOf(value);
    const claim = this.claims.get(id);
    if (claim) {
      const previous = claim.parent;
      claim.value = value;
      if (previous === parent) return;
      this.unlink(id, previous);
      claim.parent = parent;
    } else {
      this.claims.set(id, { value, parent, order: this.nextOrder++ });
      this.externalParents.delete(id);
    }
    getOrCreateSet(this.children, parent).add(id);
    if (parent === null || !this.claims.has(parent))
      this.externalParents.add(parent);
  }

  delete(id: NodeId): boolean {
    const claim = this.claims.get(id);
    if (!claim) return false;
    this.unlink(id, claim.parent);
    this.claims.delete(id);
    if (this.children.has(id)) this.externalParents.add(id);
    return true;
  }

  private unlink(id: NodeId, parent: NodeId | null): void {
    const ids = this.children.get(parent)!;
    ids.delete(id);
    if (ids.size === 0) {
      this.children.delete(parent);
      this.externalParents.delete(parent);
    }
  }
}
