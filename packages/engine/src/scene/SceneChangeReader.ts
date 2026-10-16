import type { NodeComponents } from '../nodes/types';

/** One node's changes since a consumer's last read. Missing touched keys mean
 * a full update; one non-position transform edit revokes batch precision. */
export interface RecentNodeChange {
  readonly touched: ReadonlySet<keyof NodeComponents> | undefined;
  readonly positionOnly: boolean | undefined;
  /** Child links/order changed, without a payload write to this parent. */
  readonly hierarchyOnly?: true;
}

/** Atomic changed membership, component keys and position precision. */
export type SceneChanges = ReadonlyMap<string, RecentNodeChange>;

/** One consumer's pending delivery, independent of every other reader. */
export interface SceneChangeReader {
  read(): SceneChanges;
  dispose(): void;
}

interface PendingNodeChange {
  full: boolean;
  touched: Set<keyof NodeComponents> | undefined;
  positionOnly: boolean | undefined;
  hierarchyOnly?: true;
}

/** Pending delivery state, bounded by unread changed IDs/component keys.
 * Every consumer uses this same row accumulator; reads transfer ownership. */
export class SceneChangeAccumulator {
  private pending = new Map<string, PendingNodeChange>();

  private row(id: string, hierarchyOnly = false): PendingNodeChange {
    let row = this.pending.get(id);
    if (!row) {
      row = { full: false, touched: undefined, positionOnly: undefined };
      if (hierarchyOnly) row.hierarchyOnly = true;
      this.pending.set(id, row);
    }
    if (!hierarchyOnly) delete row.hierarchyOnly;
    return row;
  }

  recordChanged(id: string, fullUpdate = false): void {
    const row = this.row(id);
    if (fullUpdate) this.markFull(row);
  }

  recordTouchedChange(
    id: string,
    prefixes: ReadonlySet<keyof NodeComponents> | undefined,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
  ): void {
    this.recordObserverTouchedChange(id, prefixes, positionOnly, fullUpdate);
  }

  /** Public read shapes stay independent mutable Sets, regardless of input form. */
  recordObserverTouchedChange(
    id: string,
    prefixes:
      | keyof NodeComponents
      | symbol
      | ReadonlySet<keyof NodeComponents>
      | undefined,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
    hierarchyOnly = false,
  ): void {
    const row = this.row(id, hierarchyOnly);
    if (fullUpdate) this.markFull(row);
    if (row.full) return;
    if (typeof prefixes === 'string') {
      const keys = row.touched ?? (row.touched = new Set());
      keys.add(prefixes);
    } else if (typeof prefixes !== 'symbol' && prefixes && prefixes.size > 0) {
      const keys = row.touched ?? (row.touched = new Set());
      for (const key of prefixes) keys.add(key);
    }
    if (positionOnly !== undefined)
      row.positionOnly = (row.positionOnly ?? true) && positionOnly;
  }

  private markFull(row: PendingNodeChange): void {
    delete row.hierarchyOnly;
    row.full = true;
    row.touched = undefined;
    row.positionOnly = undefined;
  }

  read(): SceneChanges {
    const out = this.pending;
    this.pending = new Map();
    return out;
  }
}
