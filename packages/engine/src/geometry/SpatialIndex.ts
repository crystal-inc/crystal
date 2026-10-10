import RBush from 'rbush';
import type { Bounds } from './types';

/**
 * One stored entry. The four box fields are what RBush reads (it expects
 * `{ minX, minY, maxX, maxY }` by default), and `id` carries the payload back
 * out of `search`. We keep a `Map<id, SpatialItem>` alongside the tree so
 * `update` / `remove` can hand RBush the EXACT object reference it stored —
 * its default `remove` compares by reference, no per-entry equals scan needed.
 */
interface SpatialItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: string;
}

function toItem(id: string, bounds: Bounds): SpatialItem {
  return {
    minX: bounds.x,
    minY: bounds.y,
    maxX: bounds.x + bounds.width,
    maxY: bounds.y + bounds.height,
    id,
  };
}

/**
 * A spatial index over node AABBs, backed by an R-tree (`rbush`). Maps string
 * ids to axis-aligned bounding boxes and answers "which ids intersect this
 * rect?" in roughly O(log n + k) instead of the O(n) brute-force scan.
 *
 * The renderer keeps one of these in step with the scene's visual bounds and
 * queries it for hit-test candidate pre-filtering.
 */
export class SpatialIndex {
  private tree = new RBush<SpatialItem>();
  private items = new Map<string, SpatialItem>();

  /** Insert a new id with its AABB. If the id already exists it is replaced. */
  insert(id: string, bounds: Bounds): void {
    this.replaceItem(toItem(id, bounds));
  }

  /** Move an entry, retaining the tree when its exact AABB is unchanged. */
  update(id: string, bounds: Bounds): void {
    const previous = this.items.get(id);
    if (
      previous &&
      previous.minX === bounds.x &&
      previous.minY === bounds.y &&
      previous.maxX === bounds.x + bounds.width &&
      previous.maxY === bounds.y + bounds.height
    )
      return;
    this.replaceItem(toItem(id, bounds));
  }

  private replaceItem(item: SpatialItem): void {
    const previous = this.items.get(item.id);
    if (previous) this.tree.remove(previous);
    this.items.set(item.id, item);
    this.tree.insert(item);
  }

  /**
   * Apply one final box (or removal) per id. Sparse changes retain the existing
   * tree; changing at least half a substantial index rebuilds it in one load.
   * Search results are an unordered candidate set in either case.
   *
   * A recursive scene removal can omit its descendants from the dirty set.
   * `retainsId` checks indexed ids directly, without assuming a world boundary.
   * All temporary changes belong to this synchronous call.
   */
  updateMany(
    entries: ReadonlyMap<string, Bounds | null>,
    retainsId?: (id: string) => boolean,
  ): void {
    const changed = new Map<string, SpatialItem | null>();
    for (const [id, bounds] of entries) {
      const previous = this.items.get(id);
      if (bounds === null) {
        if (previous) changed.set(id, null);
        continue;
      }
      const next = toItem(id, bounds);
      if (
        !previous ||
        previous.minX !== next.minX ||
        previous.minY !== next.minY ||
        previous.maxX !== next.maxX ||
        previous.maxY !== next.maxY
      )
        changed.set(id, next);
    }
    if (retainsId) {
      for (const id of this.items.keys()) {
        if (!retainsId(id)) changed.set(id, null);
      }
    }
    if (changed.size === 0) return;
    if (changed.size >= 64 && changed.size >= this.items.size / 2) {
      for (const [id, item] of changed) {
        if (item === null) this.items.delete(id);
        else this.items.set(id, item);
      }
      this.tree.clear();
      this.tree.load([...this.items.values()]);
    } else {
      for (const [id, item] of changed) {
        if (item === null) this.remove(id);
        else this.replaceItem(item);
      }
    }
  }

  /** Remove an id. No-op if it isn't tracked. */
  remove(id: string): void {
    const existing = this.items.get(id);
    if (!existing) return;
    this.tree.remove(existing);
    this.items.delete(id);
  }

  /**
   * Replace the entire contents with `entries`. Uses RBush's bulk `load` after
   * a `clear`, which is faster and produces a better-balanced tree than
   * inserting each entry individually.
   */
  bulkLoad(entries: Iterable<[string, Bounds]>): void {
    this.tree.clear();
    this.items.clear();
    const items: SpatialItem[] = [];
    for (const [id, bounds] of entries) {
      const item = toItem(id, bounds);
      this.items.set(id, item);
      items.push(item);
    }
    this.tree.load(items);
  }

  /** Unordered ids whose AABB intersects `rect`. */
  search(rect: Bounds): string[] {
    const box = {
      minX: rect.x,
      minY: rect.y,
      maxX: rect.x + rect.width,
      maxY: rect.y + rect.height,
    };
    return this.tree.search(box).map((item) => item.id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  clear(): void {
    this.tree.clear();
    this.items.clear();
  }

  get size(): number {
    return this.items.size;
  }
}
