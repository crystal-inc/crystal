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
  private hidden: () => ((id: string) => boolean) | undefined = () => undefined;

  /**
   * Entries {@link search} skips while they stay stored, asked on every search,
   * so an owner can hide them at once without removing each one.
   */
  hideFromSearch(hidden: () => ((id: string) => boolean) | undefined): void {
    this.hidden = hidden;
  }

  /** Insert a new id with its AABB. If the id already exists it is replaced. */
  insert(id: string, bounds: Bounds): void {
    const existing = this.items.get(id);
    if (existing) this.tree.remove(existing);
    const item = toItem(id, bounds);
    this.items.set(id, item);
    this.tree.insert(item);
  }

  /**
   * Move an existing entry to a new AABB. Removes the stored item by reference,
   * mutates its four box fields in place, and re-inserts it — no equals scan.
   * If the id isn't tracked yet, behaves like `insert`.
   */
  update(id: string, bounds: Bounds): void {
    const existing = this.items.get(id);
    if (!existing) {
      this.insert(id, bounds);
      return;
    }
    this.tree.remove(existing);
    existing.minX = bounds.x;
    existing.minY = bounds.y;
    existing.maxX = bounds.x + bounds.width;
    existing.maxY = bounds.y + bounds.height;
    this.tree.insert(existing);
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
    for (const [id, bounds] of entries) this.items.set(id, toItem(id, bounds));
    this.tree.load([...this.items.values()]);
  }

  /**
   * Insert or replace many entries at once, keeping every other one. RBush
   * bulk-builds the batch into one subtree and grafts it, rather than
   * splitting nodes once per entry as {@link insert} would.
   */
  insertMany(entries: Iterable<readonly [string, Bounds]>): void {
    // Keyed by id: an id repeated in the batch is loaded once, with its last box.
    const batch = new Map<string, SpatialItem>();
    for (const [id, bounds] of entries) {
      const existing = this.items.get(id);
      if (existing && !batch.has(id)) this.tree.remove(existing);
      const item = toItem(id, bounds);
      this.items.set(id, item);
      batch.set(id, item);
    }
    this.tree.load([...batch.values()]);
  }

  /** Ids whose AABB intersects `rect`. */
  search(rect: Bounds): string[] {
    const box = {
      minX: rect.x,
      minY: rect.y,
      maxX: rect.x + rect.width,
      maxY: rect.y + rect.height,
    };
    const ids = this.tree.search(box).map((item) => item.id);
    const hidden = this.hidden();
    return hidden ? ids.filter((id) => !hidden(id)) : ids;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  /**
   * {@link bulkLoad}, where an entry's `null` box keeps the box already stored
   * for that id, exactly. A caller that knows which entries changed rebuilds a
   * bulk-loaded tree without re-deriving every unchanged box. An id with a
   * `null` box that isn't tracked is left out.
   */
  bulkLoadKeeping(entries: Iterable<readonly [string, Bounds | null]>): void {
    const kept = this.items;
    this.tree.clear();
    this.items = new Map();
    for (const [id, bounds] of entries) {
      const previous = bounds === null ? kept.get(id) : undefined;
      if (bounds === null && previous === undefined) continue;
      const item =
        previous === undefined
          ? toItem(id, bounds!)
          : {
              minX: previous.minX,
              minY: previous.minY,
              maxX: previous.maxX,
              maxY: previous.maxY,
              id,
            };
      this.items.set(id, item);
    }
    this.tree.load([...this.items.values()]);
  }

  clear(): void {
    this.tree.clear();
    this.items.clear();
  }

  get size(): number {
    return this.items.size;
  }
}
