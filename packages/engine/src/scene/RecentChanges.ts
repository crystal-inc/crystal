import type { BaseNode, NodeComponents } from '../nodes/types';
import {
  SceneChangeAccumulator,
  type SceneChangeReader,
  type RecentNodeChange,
} from './SceneChangeReader';
export type { RecentNodeChange } from './SceneChangeReader';

/** Graph-owned change fan-out. Every consumer receives an independent coherent
 * journal with metadata owned separately from observer rows and subscribers. */
export class RecentChanges {
  private changedNodeIds = new Set<string>();
  private readonly journal = new SceneChangeAccumulator();
  // Pending delivery registry, bounded by live consumers. Readers start at
  // current content; their owner seeds once and disposes on rebind/close.
  private readonly readers = new Set<SceneChangeAccumulator>();

  createReader(
    previousFor?: ReadonlySet<keyof NodeComponents>,
  ): SceneChangeReader {
    const accumulator = new SceneChangeAccumulator(previousFor);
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

  recordChanged(id: string, fullUpdate = false, previous?: BaseNode): void {
    this.changedNodeIds.add(id);
    this.journal.recordChanged(id, fullUpdate);
    for (const reader of this.readers)
      reader.recordChanged(id, fullUpdate, previous);
  }

  /** Hierarchy projection can invalidate a row without a direct node event. */
  recordFullChange(id: string, previous: BaseNode): void {
    this.recordChanged(id, true, previous);
  }

  recordTouchedChange(
    id: string,
    prefixes: ReadonlySet<keyof NodeComponents> | undefined,
    positionOnly: boolean | undefined,
    fullUpdate: boolean,
    previous?: BaseNode,
    siblingOrderOnly = false,
  ): void {
    this.changedNodeIds.add(id);
    this.journal.recordTouchedChange(
      id,
      prefixes,
      positionOnly,
      fullUpdate,
      undefined,
      siblingOrderOnly,
    );
    for (const reader of this.readers)
      reader.recordTouchedChange(
        id,
        prefixes,
        positionOnly,
        fullUpdate,
        previous,
        siblingOrderOnly,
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
