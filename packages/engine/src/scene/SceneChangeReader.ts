import type { NodeComponents } from '../nodes/types';

/** Changes since this consumer's last read; absence of touches means full update. */
export interface SceneChanges {
  readonly nodes: ReadonlySet<string>;
  readonly touches: ReadonlyMap<string, ReadonlySet<keyof NodeComponents>>;
  readonly transformPositionOnly: ReadonlyMap<string, boolean>;
}

/** One consumer's pending delivery, independent of every other reader. */
export interface SceneChangeReader {
  read(): SceneChanges;
  dispose(): void;
}

/** Pending delivery state, bounded by unread changed IDs/component keys. */
export class SceneChangeAccumulator {
  private nodes = new Set<string>();
  private touches = new Map<string, Set<keyof NodeComponents>>();
  private positions = new Map<string, boolean>();
  private fullUpdates = new Set<string>();

  recordChanged(id: string, fullUpdate: boolean): void {
    this.nodes.add(id);
    if (fullUpdate) {
      this.fullUpdates.add(id);
      this.touches.delete(id);
      this.positions.delete(id);
    }
  }

  recordTouched(
    id: string,
    keys: ReadonlySet<keyof NodeComponents> | undefined,
  ): void {
    if (!keys?.size || this.fullUpdates.has(id)) return;
    let accumulated = this.touches.get(id);
    if (!accumulated) this.touches.set(id, (accumulated = new Set()));
    for (const key of keys) accumulated.add(key);
  }

  recordTransformPositionOnly(id: string, value: boolean | undefined): void {
    if (value === undefined || this.fullUpdates.has(id)) return;
    this.positions.set(id, (this.positions.get(id) ?? true) && value);
  }

  read(): SceneChanges {
    // The legacy API has the same drain-order contract: IDs clear both
    // companion journals. Independent consumers take all three atomically.
    const touches = this.drainTouchedComponents();
    const transformPositionOnly = this.drainTransformPositionOnly();
    return {
      nodes: this.drainChangedNodeIds(),
      touches,
      transformPositionOnly,
    };
  }

  drainChangedNodeIds(): ReadonlySet<string> {
    const nodes = this.nodes;
    this.nodes = new Set();
    this.touches = new Map();
    this.positions = new Map();
    this.fullUpdates.clear();
    return nodes;
  }

  drainTouchedComponents(): ReadonlyMap<
    string,
    ReadonlySet<keyof NodeComponents>
  > {
    const touches = this.touches;
    this.touches = new Map();
    return touches;
  }

  drainTransformPositionOnly(): ReadonlyMap<string, boolean> {
    const positions = this.positions;
    this.positions = new Map();
    return positions;
  }
}
