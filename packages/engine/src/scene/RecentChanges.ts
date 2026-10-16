import type { NodeComponents } from '../nodes/types';
import {
  SceneChangeAccumulator,
  type SceneChangeReader,
  type RecentNodeChange,
} from './SceneChangeReader';
export type { RecentNodeChange } from './SceneChangeReader';

type ComponentTouches =
  | keyof NodeComponents
  | symbol
  | ReadonlySet<keyof NodeComponents>
  | undefined;

/** Graph-owned change fan-out. Every consumer receives an independent coherent
 * journal with metadata owned separately from observer rows and subscribers. */
export class RecentChanges {
  private changedNodeIds = new Set<string>();
  private readonly journal = new SceneChangeAccumulator();
  // Pending delivery registry, bounded by live consumers. Readers start at
  // current content; their owner seeds once and disposes on rebind/close.
  private readonly readers = new Set<SceneChangeAccumulator>();

  createReader(): SceneChangeReader {
    const accumulator = new SceneChangeAccumulator();
    this.readers.add(accumulator);
    return {
      read: () => accumulator.read(),
      dispose: () => {
        this.readers.delete(accumulator);
        accumulator.read();
      },
    };
  }

  dispose(): void {
    for (const reader of this.readers) reader.read();
    this.readers.clear();
    this.journal.read();
    this.clearBatch();
  }

  recordChanged(id: string, fullUpdate = false): void {
    this.changedNodeIds.add(id);
    this.journal.recordChanged(id, fullUpdate);
    for (const reader of this.readers) reader.recordChanged(id, fullUpdate);
  }

  /** Hierarchy projection can invalidate a row without a direct node event. */
  recordFullChange(id: string): void {
    this.recordChanged(id, true);
  }

  recordTouchedChange(
    id: string,
    prefixes: ReadonlySet<keyof NodeComponents> | undefined,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
  ): void {
    this.recordObserverTouchedChange(id, prefixes, positionOnly, fullUpdate);
  }

  /** Private publication inputs are copied into each consumer-owned journal. */
  recordObserverTouchedChange(
    id: string,
    prefixes: ComponentTouches,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
  ): void {
    this.changedNodeIds.add(id);
    this.recordPendingTouches(id, prefixes, positionOnly, fullUpdate);
  }

  /** Child links/order live on child records. Consumers must also invalidate
   * the old and new parent without claiming a write to either parent node. */
  recordHierarchyChange(id: string): void {
    this.recordPendingTouches(id, 'children', undefined, false, true);
  }

  private recordPendingTouches(
    id: string,
    prefixes: ComponentTouches,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
    hierarchyOnly = false,
  ): void {
    this.journal.recordObserverTouchedChange(
      id,
      prefixes,
      positionOnly,
      fullUpdate,
      hierarchyOnly,
    );
    for (const reader of this.readers)
      reader.recordObserverTouchedChange(
        id,
        prefixes,
        positionOnly,
        fullUpdate,
        hierarchyOnly,
      );
  }

  /** The per-observer-batch set is independent of every polling journal. */
  currentBatch(): ReadonlySet<string> {
    return this.changedNodeIds;
  }

  clearBatch(): void {
    this.changedNodeIds = new Set();
  }

  drainNodeChanges(): ReadonlyMap<string, RecentNodeChange> {
    return this.journal.read();
  }
}
