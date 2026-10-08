import type { NodeComponents } from '../nodes/types';

/** One node's accumulated changes since the last polling consumer drain.
 * Missing touched keys mean a full update. Position precision is monotone:
 * one non-position transform edit revokes it for the whole accumulated batch. */
export interface RecentNodeChange {
  readonly touched: ReadonlySet<keyof NodeComponents> | undefined;
  readonly positionOnly: boolean | undefined;
}

interface PendingNodeChange {
  full: boolean;
  touched: Set<keyof NodeComponents> | undefined;
  positionOnly: boolean | undefined;
}

/** SceneGraph's change journal. Owns metadata copies independently of observer
 * rows and subscribers. One row replaces parallel id, touched, precision and
 * full-update collections; a drain detaches the complete journal atomically. */
export class RecentChanges {
  private changedNodeIds = new Set<string>();
  private pending = new Map<string, PendingNodeChange>();

  private row(id: string): PendingNodeChange {
    let row = this.pending.get(id);
    if (!row) {
      row = { full: false, touched: undefined, positionOnly: undefined };
      this.pending.set(id, row);
    }
    return row;
  }

  recordChanged(id: string, fullUpdate = false): void {
    this.changedNodeIds.add(id);
    const row = this.row(id);
    if (fullUpdate) this.markFull(row);
  }

  recordTouchedChange(
    id: string,
    prefixes: ReadonlySet<keyof NodeComponents> | undefined,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
  ): void {
    this.changedNodeIds.add(id);
    const row = this.row(id);
    if (fullUpdate) this.markFull(row);
    if (row.full) return;
    if (prefixes && prefixes.size > 0) {
      const keys = row.touched ?? (row.touched = new Set());
      for (const key of prefixes) keys.add(key);
    }
    if (positionOnly !== undefined)
      row.positionOnly = (row.positionOnly ?? true) && positionOnly;
  }

  private markFull(row: PendingNodeChange): void {
    row.full = true;
    row.touched = undefined;
    row.positionOnly = undefined;
  }

  /** The per-observer-batch set is independent of the polling journal. */
  currentBatch(): ReadonlySet<string> {
    return this.changedNodeIds;
  }

  clearBatch(): void {
    this.changedNodeIds = new Set();
  }

  drainNodeChanges(): ReadonlyMap<string, RecentNodeChange> {
    const out = this.pending;
    this.pending = new Map();
    return out;
  }

  /** Id-only consumers discard all associated metadata together. */
  drainChangedNodeIds(): ReadonlySet<string> {
    const out = new Set(this.pending.keys());
    this.pending = new Map();
    return out;
  }

  /** Independent component readers detach their keys before the id drain. */
  drainTouchedComponents(): ReadonlyMap<
    string,
    ReadonlySet<keyof NodeComponents>
  > {
    const out = new Map<string, ReadonlySet<keyof NodeComponents>>();
    for (const [id, row] of this.pending) {
      if (row.touched === undefined) continue;
      out.set(id, row.touched);
      row.touched = undefined;
    }
    return out;
  }

  drainTransformPositionOnly(): ReadonlyMap<string, boolean> {
    const out = new Map<string, boolean>();
    for (const [id, row] of this.pending) {
      if (row.positionOnly === undefined) continue;
      out.set(id, row.positionOnly);
      row.positionOnly = undefined;
    }
    return out;
  }
}
