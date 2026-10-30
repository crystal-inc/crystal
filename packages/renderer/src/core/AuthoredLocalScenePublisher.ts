import type { BaseNode } from '@repo/engine/nodes';
import type {
  LocalSceneComponentPatch,
  OwnedLocalScene,
} from '@repo/engine/scene';
import type {
  AuthoredScenePreview,
  PresenceProvider,
} from './PresenceProvider';

function mergeAuthoredPatch(
  previous: LocalSceneComponentPatch | undefined,
  patch: LocalSceneComponentPatch,
): LocalSceneComponentPatch {
  const next = { ...previous };
  for (const key of Object.keys(patch) as (keyof LocalSceneComponentPatch)[]) {
    const value = patch[key];
    const before = next[key];
    Object.assign(next, {
      [key]:
        value && before && typeof value === 'object' && !Array.isArray(value)
          ? { ...before, ...value }
          : value,
    });
  }
  return next;
}

const activePublishers = new WeakMap<PresenceProvider, object>();

/** Opt-in adapter for authored previews; never observes unrelated LocalScene owners. */
export function createAuthoredLocalScenePublisher(
  presence: PresenceProvider,
  previewId: string,
): { wrap(scene: OwnedLocalScene): OwnedLocalScene; clear(): void } {
  const token = {};
  const owners = new Map<
    OwnedLocalScene['owner'],
    {
      overrides: Map<string, LocalSceneComponentPatch>;
      ghosts: Map<
        string,
        { node: BaseNode; parentId: string | null; index?: string }
      >;
      hidden: Set<string>;
      reparents: Map<
        string,
        { nodeId: string; parentId: string | null; index?: string }
      >;
      reorders: Map<string, { nodeId: string; index: string }>;
    }
  >();
  let depth = 0;
  let publicationPending = false;
  const publish = () => {
    if (depth > 0) {
      publicationPending = true;
      return;
    }
    publicationPending = false;
    const overrides = new Map<string, LocalSceneComponentPatch>();
    const ghosts = new Map<
      string,
      { node: BaseNode; parentId: string | null; index?: string }
    >();
    const hidden = new Set<string>();
    const reparents = new Map<
      string,
      { nodeId: string; parentId: string | null; index?: string }
    >();
    const reorders = new Map<string, { nodeId: string; index: string }>();
    for (const state of owners.values()) {
      for (const [id, patch] of state.overrides)
        overrides.set(id, mergeAuthoredPatch(overrides.get(id), patch));
      for (const entry of state.ghosts) ghosts.set(...entry);
      for (const id of state.hidden) hidden.add(id);
      for (const entry of state.reparents) reparents.set(...entry);
      for (const entry of state.reorders) reorders.set(...entry);
    }
    if (
      overrides.size +
        ghosts.size +
        hidden.size +
        reparents.size +
        reorders.size ===
      0
    ) {
      if (activePublishers.get(presence) === token) {
        activePublishers.delete(presence);
        presence.publishLocalScenePreview?.(null);
      }
      return;
    }
    activePublishers.set(presence, token);
    const preview: AuthoredScenePreview = {
      previewId,
      overrides: new Map(overrides),
      ghosts: [...ghosts.values()],
      hiddenNodeIds: [...hidden],
      reparents: [...reparents.values()],
      reorders: [...reorders.values()],
    };
    presence.publishLocalScenePreview?.(preview);
  };
  const clear = () => {
    owners.clear();
    if (activePublishers.get(presence) !== token) return;
    activePublishers.delete(presence);
    presence.publishLocalScenePreview?.(null);
  };
  return {
    clear,
    wrap(scene) {
      let owned = owners.get(scene.owner);
      if (!owned) {
        owned = {
          overrides: new Map(),
          ghosts: new Map(),
          hidden: new Set(),
          reparents: new Map(),
          reorders: new Map(),
        };
        owners.set(scene.owner, owned);
      }
      const { overrides, ghosts, hidden, reparents, reorders } = owned;
      return {
        owner: scene.owner,
        getEffectiveNode: (id) => scene.getEffectiveNode(id),
        getEffectiveParent: (id) => scene.getEffectiveParent(id),
        isEmpty: () => scene.isEmpty(),
        batch(action) {
          depth++;
          try {
            scene.batch(action);
          } finally {
            depth--;
            if (depth === 0 && publicationPending) publish();
          }
        },
        addGhost(node, parentId, index) {
          scene.addGhost(node, parentId, index);
          ghosts.set(node.id, { node, parentId, index });
          publish();
        },
        remove(id) {
          scene.remove(id);
          ghosts.delete(id);
          overrides.delete(id);
          hidden.delete(id);
          reparents.delete(id);
          reorders.delete(id);
          publish();
        },
        overrideNode(id, patch) {
          scene.overrideNode(id, patch);
          // Record only this author's patches. Reading the aggregate effective node
          // here would inadvertently broadcast unrelated AI/plugin owners.
          overrides.set(id, mergeAuthoredPatch(overrides.get(id), patch));
          publish();
        },
        replaceOverride(id, patch) {
          scene.replaceOverride(id, patch);
          if (Object.keys(patch).length === 0) overrides.delete(id);
          else overrides.set(id, mergeAuthoredPatch(undefined, patch));
          publish();
        },
        releaseOverride(id) {
          scene.releaseOverride(id);
          if (overrides.delete(id)) publish();
        },
        reparent(nodeId, parentId, index) {
          scene.reparent(nodeId, parentId, index);
          reparents.set(nodeId, { nodeId, parentId, index });
          publish();
        },
        releaseReparent(id) {
          scene.releaseReparent(id);
          if (reparents.delete(id)) publish();
        },
        reorder(nodeId, index) {
          scene.reorder(nodeId, index);
          reorders.set(nodeId, { nodeId, index });
          publish();
        },
        releaseReorder(id) {
          scene.releaseReorder(id);
          if (reorders.delete(id)) publish();
        },
        setHidden(id, value) {
          scene.setHidden(id, value);
          if (value) hidden.add(id);
          else hidden.delete(id);
          publish();
        },
        clear() {
          scene.clear();
          owners.delete(scene.owner);
          publish();
        },
      };
    },
  };
}
