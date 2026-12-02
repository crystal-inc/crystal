import type {
  LocalScene,
  OverlayOwner,
  SceneChangeReader,
  SceneGraphLike,
} from '@repo/engine/scene';

/** What changed in the scene a gesture reads, by node id. */
export interface GestureSceneChange {
  /** `committed` is the document; `overlay` is a LocalScene write. */
  readonly source: 'committed' | 'overlay';
  /** The overlay owner that wrote it, `null` for the committed document. */
  readonly owner: OverlayOwner | null;
  /** The ids it touched; `null` when unknown, so anything may have changed. */
  readonly ids: readonly string[] | null;
}

/**
 * One gesture's view of edits to the scene it reads. Derivations a gesture
 * keeps across pointer moves listen here and drop themselves only when an
 * edit touches what they read, rather than on every document or overlay
 * revision: a peer or an agent writing elsewhere on the page keeps them.
 *
 * Owner: one gesture. Committed edits are pending delivery from one change
 * reader on the gesture's graph, delivered by {@link drain}; overlay edits
 * arrive as LocalScene announces them. Disposed with the gesture.
 */
export class GestureSceneChanges {
  private readonly listeners = new Set<(change: GestureSceneChange) => void>();
  private readonly reader: SceneChangeReader | null;
  private readonly unsubscribe: () => void;
  private readonly graph: SceneGraphLike;
  private drainedVersion: number;

  constructor(graph: SceneGraphLike, localScene: LocalScene) {
    this.graph = graph;
    this.drainedVersion = graph.getVersion();
    this.reader = graph.createChangeReader?.() ?? null;
    this.unsubscribe = localScene.subscribe(({ owner, kind, affectedIds }) =>
      this.emit({
        source: 'overlay',
        owner,
        ids: kind === 'rebind' ? null : affectedIds,
      }),
    );
  }

  listen(listener: (change: GestureSceneChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Deliver the committed edits made since the previous drain. */
  drain(): void {
    if (!this.reader) {
      const version = this.graph.getVersion();
      if (version === this.drainedVersion) return;
      this.drainedVersion = version;
      this.emit({ source: 'committed', owner: null, ids: null });
      return;
    }
    const changes = this.reader.read();
    if (changes.size > 0)
      this.emit({ source: 'committed', owner: null, ids: [...changes.keys()] });
  }

  dispose(): void {
    this.unsubscribe();
    this.reader?.dispose();
    this.listeners.clear();
  }

  private emit(change: GestureSceneChange): void {
    for (const listener of [...this.listeners]) listener(change);
  }
}
