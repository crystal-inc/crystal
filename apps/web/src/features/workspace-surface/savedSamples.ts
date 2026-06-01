import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { SavedSampleMeta, WorkspaceSavedSamples } from '@repo/workspace/surface';
import type { SceneGraphLike } from '@repo/engine/scene';
import { deepCloneSubtree } from '@repo/engine/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

export const SAMPLES_PAGE_NAME = '__samples__';

// Minimum time the generation indicator stays up after a replay — the clone +
// commit is near-instant, so without a floor the bar would only flash.
const REPLAY_INDICATOR_MS = 1500;

/**
 * Clone a subtree for a saved sample. `instance` markers are KEPT: an instance's
 * content is a snapshot of its active variant, which lives on the page (under its
 * ComponentSet) — `deepCloneSubtree` copies the `activeVariantId` verbatim, so a
 * cloned instance still resolves against that live variant and the renderer's
 * InstanceRenderer paints it. Stripping the instance marker (an earlier attempt to
 * fix a replay freeze that turned out to be an unrelated viewport-animation bug)
 * turned instances into empty frames and DROPPED their visible content (e.g. the
 * images inside avatar/logo components). So we no longer strip it.
 *
 * `component` / `componentSet` markers ARE stripped: a saved sample is a flat
 * snapshot, not a live component set, and keeping those would register a duplicate
 * ComponentSet (with fresh ids) on commit. A plain screen design contains neither
 * (its variants live elsewhere), so this is defensive insurance with no effect on
 * the common case.
 *
 * Caveat: because instances resolve against the live variant, a sample replayed on
 * a page that lacks the original ComponentSet renders those instances blank. Making
 * the snapshot fully self-contained (detaching instances at clone time) is a future
 * improvement — for now replay onto the originating page is 1:1.
 */
function cloneForSample(graph: SceneGraphLike, rootId: string) {
  const clones = deepCloneSubtree(graph, rootId);
  for (const c of clones) {
    delete c.components.component;
    delete c.components.componentSet;
  }
  return clones;
}

export function visiblePages(doc: WorkspaceDoc): readonly WorkspacePage[] {
  return doc.getPages().filter((p) => p.name !== SAMPLES_PAGE_NAME);
}

function samplesPage(doc: WorkspaceDoc): WorkspacePage | undefined {
  return doc.getPages().find((p) => p.name === SAMPLES_PAGE_NAME);
}

function ensureSamplesPage(doc: WorkspaceDoc): WorkspacePage {
  return samplesPage(doc) ?? doc.getPage(doc.addPage(SAMPLES_PAGE_NAME))!;
}

function activePage(doc: WorkspaceDoc): WorkspacePage | undefined {
  const id = useActivePageStore.getState().activePageId;
  const page = id ? doc.getPage(id) : undefined;
  if (page && page.name !== SAMPLES_PAGE_NAME) return page;
  return visiblePages(doc)[0];
}

export function createSavedSamples(doc: WorkspaceDoc): WorkspaceSavedSamples {
  return {
    async save(selectedId) {
      const src = activePage(doc);
      const original = src?.sceneGraph.getNode(selectedId);
      if (!src || !original) return null;
      const name = original.name;
      const clones = cloneForSample(src.sceneGraph, selectedId);
      if (clones.length === 0) return null;
      const rootId = clones[0]!.id;
      await doc.atomic('Save sample', () => {
        const dest = ensureSamplesPage(doc).sceneGraph;
        for (const c of clones) dest.addNode(c, c.parentId);
      });
      return { id: rootId, name };
    },
    async list() {
      const page = samplesPage(doc);
      if (!page) return [];
      return page.sceneGraph.getRootIds().flatMap((id): SavedSampleMeta[] => {
        const n = page.sceneGraph.getNode(id);
        return n ? [{ id, name: n.name }] : [];
      });
    },
    async delete(id) {
      const page = samplesPage(doc);
      if (!page || !page.sceneGraph.getNode(id)) return;
      await doc.atomic('Delete sample', () => page.sceneGraph.removeNode(id));
    },
    async instantiate(id) {
      const page = samplesPage(doc);
      if (!page || !page.sceneGraph.getNode(id)) return null;
      const dest = activePage(doc);
      if (!dest) return null;
      // Strip markers again at instantiate so EXISTING samples saved before this
      // fix (markers still on the holding clone) also replay safely.
      const clones = cloneForSample(page.sceneGraph, id);
      if (clones.length === 0) return null;
      const newRootId = clones[0]!.id;
      // Surface the generation indicator: replaying a sample reads as the same
      // activity as an agent run. Cleared on a fire-and-forget timer so the
      // returned id isn't delayed for the caller.
      useAiAgentStore.getState().setReplaying(true);
      try {
        await doc.atomic('Replay sample', () => {
          for (const c of clones) dest.sceneGraph.addNode(c, c.parentId);
        });
      } finally {
        setTimeout(() => useAiAgentStore.getState().setReplaying(false), REPLAY_INDICATOR_MS);
      }
      return newRootId;
    },
  };
}
