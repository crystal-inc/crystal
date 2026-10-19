import { effectiveSceneGraph } from '../rendering/helpers/effectiveSceneGraph';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { LocalScene, SceneGraphLike } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../types';
import type { PresenceProvider } from './PresenceProvider';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
} from './effectiveTransform';

/** Projects remote authored state into the one visible LocalScene, never the document. */
export class RemoteSceneProjection {
  private readonly owner = Symbol('remote-collaboration');
  private updating = false;
  private disposed = false;
  private previousIds = new Set<string>();
  private readonly unsubscribe: (() => void)[];
  /** Owner: this projection; valid for one peer/frame, cleared before decoding and disposed on teardown. */
  private readonly transforms = new WorldTransformCache();

  private readonly state: Pick<
    CanvasStateProvider,
    'getGraph' | 'getActivePageId' | 'subscribe'
  >;
  private readonly presence: PresenceProvider;
  private readonly scene: LocalScene;
  private readonly invalidate: (ids: readonly string[]) => void;

  constructor(
    state: Pick<
      CanvasStateProvider,
      'getGraph' | 'getActivePageId' | 'subscribe'
    >,
    presence: PresenceProvider,
    scene: LocalScene,
    invalidate: (ids: readonly string[]) => void,
  ) {
    this.state = state;
    this.presence = presence;
    this.scene = scene;
    this.invalidate = invalidate;
    this.unsubscribe = [
      presence.subscribe(() => this.update()),
      state.subscribe(() => this.update()),
      scene.subscribe((change) => {
        if (change.owner !== this.owner) this.update();
      }),
    ];
    this.update();
  }

  update(): void {
    if (this.updating || this.disposed) return;
    this.updating = true;
    try {
      const graph: SceneGraphLike = this.state.getGraph();
      const pageId = this.state.getActivePageId();
      const remotes = this.presence.getRemoteCollaborators?.(pageId) ?? [];
      if (remotes.length === 0 && this.previousIds.size === 0) return;
      const localIds = new Set(this.presence.getLocalPresence()?.nodeIds);
      const affected = new Set<string>(this.previousIds);
      const localOwns = (id: string) =>
        localIds.has(id) ||
        this.scene.getEffectiveNodeExcluding(id, this.owner, {
          normalOnly: true,
        }) !== graph.getNode(id) ||
        this.scene.getEffectiveParentExcluding(id, this.owner, {
          normalOnly: true,
        }) !== graph.getNode(id)?.parentId;
      this.previousIds = new Set<string>();
      const record = (id: string) => {
        affected.add(id);
        this.previousIds.add(id);
      };
      const canParent = (id: string, parentId: string | null): boolean => {
        const seen = new Set<string>();
        let current = parentId;
        while (current !== null) {
          if (
            current === id ||
            seen.has(current) ||
            !this.scene.getEffectiveNode(current)
          )
            return false;
          seen.add(current);
          current = this.scene.getEffectiveParent(current) ?? null;
        }
        return true;
      };
      this.scene.releaseOwner(this.owner);
      const overlay = this.scene.forOwner(this.owner);
      overlay.batch(() => {
        // Provider ordering resolves concurrent same-node previews; the last writer wins.
        for (const remote of remotes) {
          if (remote.pageId !== pageId) continue;
          const preview = remote.scenePreview;
          if (preview) {
            for (const ghost of preview.ghosts) {
              if (
                graph.getNode(ghost.node.id) ||
                localOwns(ghost.node.id) ||
                !canParent(ghost.node.id, ghost.parentId)
              )
                continue;
              overlay.addGhost(
                {
                  ...ghost.node,
                  components: {
                    ...ghost.node.components,
                    appearance: {
                      ...ghost.node.components.appearance,
                      locked: true,
                    },
                  },
                },
                ghost.parentId,
                ghost.index,
              );
              record(ghost.node.id);
            }
            for (const [id, patch] of preview.overrides) {
              if (localOwns(id)) continue;
              overlay.overrideNode(id, patch);
              record(id);
            }
            for (const id of preview.hiddenNodeIds)
              if (!localOwns(id)) {
                overlay.setHidden(id, true);
                record(id);
              }
            for (const move of preview.reparents)
              if (
                !localOwns(move.nodeId) &&
                canParent(move.nodeId, move.parentId)
              ) {
                overlay.reparent(move.nodeId, move.parentId, move.index);
                record(move.nodeId);
              }
            for (const order of preview.reorders)
              if (!localOwns(order.nodeId)) {
                overlay.reorder(order.nodeId, order.index);
                record(order.nodeId);
              }
          }
          const gesture = remote.gesture;
          if (!gesture) continue;
          this.transforms.clear();
          const gestureGraph =
            gesture.kind === 'drag'
              ? effectiveSceneGraph(graph, this.scene)
              : graph;
          const frame = createEffectiveTransformFrame(gesture);
          for (const [id] of gesture.overrides) {
            const node = gestureGraph.getNode(id);
            if (!node || localOwns(id)) continue;
            const projected = projectAuthoredEditNode(
              gestureGraph,
              this.transforms,
              node,
              gesture,
              frame,
            );
            overlay.overrideNode(id, projected.components);
            record(id);
          }
        }
      });
      if (affected.size > 0) this.invalidate([...affected]);
    } finally {
      this.updating = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const off of this.unsubscribe) off();
    this.scene.releaseOwner(this.owner);
    this.transforms.dispose();
  }
}
