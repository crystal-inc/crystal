import { createCacheScope } from '@repo/shared';
import type {
  LocalScene,
  SceneGraphLike,
  ComponentIndexReader,
  OverlayOwner,
} from '@repo/engine/scene';
import type { CanvasStateProvider } from '../types';
import type {
  GesturePresence,
  PresenceProvider,
  RemoteCollaborator,
} from './PresenceProvider';
import {
  editGeometryChangesAffect,
  observeEditGeometryChanges,
} from '../systems/sceneGeometry/editGeometryInputs';

export type RemoteSceneState = Pick<
  CanvasStateProvider,
  'getGraph' | 'getActivePageId' | 'getComponentIndex' | 'subscribe'
>;
interface SourceRead {
  graph: SceneGraphLike;
  pageId: string;
  components: ComponentIndexReader;
}
interface Inputs extends SourceRead {
  remotes: readonly RemoteCollaborator[];
  local: GesturePresence | null;
  resources: object | null;
}
function sameFrames(
  left: readonly RemoteCollaborator[],
  right: readonly RemoteCollaborator[],
): boolean {
  return (
    left.length === right.length &&
    left.every((before, index) => {
      const after = right[index]!;
      return (
        before.id === after.id &&
        (before.previewRevision !== undefined ||
        after.previewRevision !== undefined
          ? before.previewRevision === after.previewRevision
          : before.gesture === after.gesture &&
            before.scenePreview === after.scenePreview)
      );
    })
  );
}

/** Qualifies receiver inputs; viewport/cursor metadata does not replace a live pose. */
export class RemoteSceneInputs {
  // Owner: one receiver. Valid until a source/ownership/resource change. Capacity: one pose.
  private readonly scope = createCacheScope();
  private readonly applied = this.scope.slot<Inputs | undefined>(undefined);
  /** Dependency frontier of offered source work, including currently blocked peers. */
  private offeredIds = new Set<string>();
  private hasGhostInstances = false;
  private bound: SourceRead | undefined;
  private stopSources: (() => void) | undefined;
  private readonly stops: readonly (() => void)[];
  private readonly state: RemoteSceneState;
  private readonly presence: PresenceProvider;
  private readonly renderedIds: () => Iterable<string>;
  private readonly resources: () => object | null;
  private readonly changed: () => void;

  constructor(
    state: RemoteSceneState,
    presence: PresenceProvider,
    scene: LocalScene,
    owner: OverlayOwner,
    renderedIds: () => Iterable<string>,
    resources: () => object | null,
    changed: () => void,
  ) {
    this.state = state;
    this.presence = presence;
    this.renderedIds = renderedIds;
    this.resources = resources;
    this.changed = changed;
    this.stops = [
      presence.subscribe(changed),
      state.subscribe(changed),
      scene.subscribe((change) => {
        if (change.owner === owner || change.kind === 'canonical-remove')
          return;
        this.refreshGeometry(change.affectedIds);
      }),
    ];
  }

  private candidates(): Set<string> {
    return new Set([...this.offeredIds, ...this.renderedIds()]);
  }

  refreshGeometry(ids?: readonly string[]): void {
    if (this.scope.disposed) return;
    if (
      ids &&
      !editGeometryChangesAffect(
        this.state.getGraph(),
        this.candidates(),
        new Set(ids),
      )
    )
      return;
    this.scope.clear();
    this.changed();
  }

  read(): (Inputs & { accept(): void }) | null {
    const read = {
      graph: this.state.getGraph(),
      pageId: this.state.getActivePageId(),
      components: this.state.getComponentIndex(),
    };
    if (
      !this.bound ||
      this.bound.graph !== read.graph ||
      this.bound.pageId !== read.pageId ||
      this.bound.components !== read.components
    ) {
      this.stopSources?.();
      this.scope.clear();
      this.bound = read;
      this.stopSources = observeEditGeometryChanges(
        read,
        () => this.candidates(),
        () => this.refreshGeometry(),
        () => this.hasGhostInstances,
      );
    }
    const next: Inputs = {
      ...read,
      remotes: (
        this.presence.getRemoteCollaborators?.(read.pageId) ?? []
      ).filter((peer) => peer.gesture || peer.scenePreview),
      local: this.presence.getLocalPresence(),
      resources: this.resources(),
    };
    const previous = this.applied.current;
    if (
      previous &&
      previous.graph === next.graph &&
      previous.pageId === next.pageId &&
      previous.components === next.components &&
      previous.local === next.local &&
      previous.resources === next.resources &&
      sameFrames(previous.remotes, next.remotes)
    )
      return null;
    this.offeredIds.clear();
    this.hasGhostInstances = false;
    const addParent = (id: string) => {
      const parent = read.graph.getNode(id)?.parentId;
      if (parent != null) this.offeredIds.add(parent);
    };
    for (const peer of next.remotes) {
      for (const id of peer.gesture?.nodeIds ?? []) this.offeredIds.add(id);
      for (const id of peer.gesture?.overrides.keys() ?? [])
        this.offeredIds.add(id);
      const preview = peer.scenePreview;
      if (!preview) continue;
      for (const id of preview.overrides.keys()) this.offeredIds.add(id);
      for (const id of preview.hiddenNodeIds) {
        this.offeredIds.add(id);
        addParent(id);
      }
      for (const ghost of preview.ghosts) {
        this.offeredIds.add(ghost.node.id);
        if (ghost.parentId !== null) this.offeredIds.add(ghost.parentId);
        if (ghost.node.components.instance) this.hasGhostInstances = true;
      }
      for (const move of preview.reparents) {
        this.offeredIds.add(move.nodeId);
        addParent(move.nodeId);
        if (move.parentId !== null) this.offeredIds.add(move.parentId);
      }
      for (const order of preview.reorders) {
        this.offeredIds.add(order.nodeId);
        addParent(order.nodeId);
      }
    }
    const token = this.scope.capture();
    return {
      ...next,
      accept: () => {
        if (this.scope.isCurrent(token)) this.applied.current = next;
      },
    };
  }

  dispose(): void {
    this.stopSources?.();
    for (const stop of this.stops) stop();
    this.offeredIds.clear();
    this.bound = undefined;
    this.scope.dispose();
  }
}
