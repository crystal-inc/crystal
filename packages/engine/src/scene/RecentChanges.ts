/** Graph-owned change fan-out, with an independent legacy destructive journal. */
import type { NodeComponents } from '../nodes/types';
import {
  SceneChangeAccumulator,
  type SceneChangeReader,
} from './SceneChangeReader';

export class RecentChanges {
  private changedNodeIds = new Set<string>();
  private readonly legacy = new SceneChangeAccumulator();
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
    this.legacy.read();
    this.clearBatch();
  }

  recordChanged(id: string, fullUpdate = true): void {
    this.changedNodeIds.add(id);
    // Preserve the legacy journal's exact touched-key behavior. Independent
    // readers additionally retain structural/full-update dominance until read.
    this.legacy.recordChanged(id, false);
    for (const reader of this.readers) reader.recordChanged(id, fullUpdate);
  }

  recordTouched(
    id: string,
    prefixes: ReadonlySet<keyof NodeComponents> | undefined,
  ): void {
    this.legacy.recordTouched(id, prefixes);
    for (const reader of this.readers) reader.recordTouched(id, prefixes);
  }

  recordTransformPositionOnly(
    id: string,
    positionOnly: boolean | undefined,
  ): void {
    this.legacy.recordTransformPositionOnly(id, positionOnly);
    for (const reader of this.readers)
      reader.recordTransformPositionOnly(id, positionOnly);
  }

  currentBatch(): ReadonlySet<string> {
    return this.changedNodeIds;
  }

  clearBatch(): void {
    this.changedNodeIds = new Set();
  }

  drainChangedNodeIds(): ReadonlySet<string> {
    return this.legacy.drainChangedNodeIds();
  }

  drainTouchedComponents(): ReadonlyMap<
    string,
    ReadonlySet<keyof NodeComponents>
  > {
    return this.legacy.drainTouchedComponents();
  }

  drainTransformPositionOnly(): ReadonlyMap<string, boolean> {
    return this.legacy.drainTransformPositionOnly();
  }
}
