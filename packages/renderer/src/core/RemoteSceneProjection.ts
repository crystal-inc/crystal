import { RemoteSceneInputs, type RemoteSceneState } from './RemoteSceneInputs';
import { effectiveSceneGraph } from '../rendering/helpers/effectiveSceneGraph';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { LocalScene, LocalSceneComponentPatch } from '@repo/engine/scene';
import { projectedComponentIndex } from '../rendering/helpers/projectedComponentIndex';
import { editGeometryInputIds } from '../systems/sceneGeometry/editGeometryInputs';
import {
  assertEditGeometryAdmissible,
  projectEditGeometry,
  SceneGeometryProjection,
  EditGeometryRejectedError,
} from '../systems/SceneGeometryProjection';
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
  private readonly inputs: RemoteSceneInputs;
  /** Owner: this projection; valid for one peer/frame, cleared before decoding and disposed on teardown. */
  private readonly transforms = new WorldTransformCache();

  private readonly scene: LocalScene;
  private readonly invalidate: (ids: readonly string[]) => void;
  private readonly geometry: SceneGeometryProjection;

  constructor(
    state: RemoteSceneState,
    presence: PresenceProvider,
    scene: LocalScene,
    invalidate: (ids: readonly string[]) => void,
    geometry = new SceneGeometryProjection({
      textLayoutMetrics: null,
    }),
  ) {
    this.scene = scene;
    this.geometry = geometry;
    this.invalidate = invalidate;
    this.inputs = new RemoteSceneInputs(
      state,
      presence,
      scene,
      this.owner,
      () => this.previousIds,
      () => this.geometry.getTextResourceVersion(),
      () => this.update(),
    );
    this.update();
  }

  update(): void {
    if (this.updating || this.disposed) return;
    this.updating = true;
    try {
      const inputs = this.inputs.read();
      if (!inputs) return;
      const { graph, pageId, components, remotes } = inputs;
      if (remotes.length === 0 && this.previousIds.size === 0) {
        inputs.accept();
        return;
      }
      const localIds = new Set(inputs.local?.nodeIds);
      const affected = new Set<string>(this.previousIds);
      const sourceIds = new Set<string>();
      const topologyInputs = new Set<string>();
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
        try {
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
                topologyInputs.add(ghost.node.id);
                if (ghost.parentId !== null) topologyInputs.add(ghost.parentId);
              }
              for (const [id, patch] of preview.overrides) {
                if (localOwns(id)) continue;
                overlay.overrideNode(id, patch);
                sourceIds.add(id);
                record(id);
              }
              for (const id of preview.hiddenNodeIds)
                if (!localOwns(id)) {
                  const parentId = this.scene.getEffectiveParent(id);
                  overlay.setHidden(id, true);
                  topologyInputs.add(id);
                  if (parentId != null) topologyInputs.add(parentId);
                  record(id);
                }
              for (const move of preview.reparents)
                if (
                  !localOwns(move.nodeId) &&
                  canParent(move.nodeId, move.parentId)
                ) {
                  const previousParent = this.scene.getEffectiveParent(
                    move.nodeId,
                  );
                  overlay.reparent(move.nodeId, move.parentId, move.index);
                  topologyInputs.add(move.nodeId);
                  if (previousParent != null)
                    topologyInputs.add(previousParent);
                  if (move.parentId !== null) topologyInputs.add(move.parentId);
                  record(move.nodeId);
                }
              for (const order of preview.reorders)
                if (!localOwns(order.nodeId)) {
                  overlay.reorder(order.nodeId, order.index);
                  topologyInputs.add(order.nodeId);
                  const parentId = this.scene.getEffectiveParent(order.nodeId);
                  if (parentId != null) topologyInputs.add(parentId);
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
              sourceIds.add(id);
              record(id);
            }
          }
          // Awareness carries authored inputs. Derive this view's geometry before
          // either body serialization or chrome reads the accepted remote pose.
          const source = new Map<string, LocalSceneComponentPatch>();
          for (const id of sourceIds) {
            const node = this.scene.getEffectiveNode(id);
            if (node) source.set(id, node.components);
          }
          const invalidatedIds = new Set([
            ...topologyInputs,
            ...editGeometryInputIds(graph, source),
          ]);
          if (invalidatedIds.size > 0) {
            const effective = effectiveSceneGraph(graph, this.scene);
            const result = projectEditGeometry(
              this.geometry,
              {
                pageId,
                graph: effective,
                components: projectedComponentIndex(
                  pageId,
                  effective,
                  components,
                ),
              },
              new Map(),
              [...invalidatedIds],
            );
            assertEditGeometryAdmissible(result);
            for (const [id, patch] of result.patches) {
              if (localOwns(id)) continue;
              overlay.overrideNode(id, patch);
              record(id);
            }
          }
        } catch (error) {
          if (!(error instanceof EditGeometryRejectedError)) throw error;
          // Reject before the batch notifies readers; no partial pose escapes.
          this.scene.releaseOwner(this.owner);
          this.previousIds.clear();
        }
      });
      inputs.accept();
      if (affected.size > 0) this.invalidate([...affected]);
    } finally {
      this.updating = false;
    }
  }

  refreshGeometry(ids: readonly string[]): void {
    this.inputs.refreshGeometry(ids);
  }

  dispose(): void {
    this.disposed = true;
    this.inputs.dispose();
    this.scene.releaseOwner(this.owner);
    this.transforms.dispose();
  }
}
