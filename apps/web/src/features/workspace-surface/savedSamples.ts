import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { SavedSampleMeta, WorkspaceSavedSamples } from '@repo/workspace/surface';
import type { SceneGraphLike } from '@repo/engine/scene';
import { deepCloneSubtree } from '@repo/engine/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';

export const SAMPLES_PAGE_NAME = '__samples__';

/**
 * Clone a subtree for a saved sample, STRIPPING the component-system markers
 * (`instance` / `component` / `componentSet`) so the clone is a plain, editable
 * subtree of frames.
 *
 * Why: `deepCloneSubtree` copies an `instance`'s `activeVariantId` / `mainComponentId`
 * VERBATIM (it only remaps `parentId`), so a cloned instance still points at the
 * ORIGINAL variant. When such a clone is committed onto the active page, the
 * renderer's InstanceRenderer synchronously `generateTexture`s the (mis-referenced)
 * variant subtree per instance — on a component-heavy design (e.g. a .fig import)
 * that thrashes / recurses and hard-freezes the tool. A saved sample is a flat
 * snapshot for replay, not a live component, so we drop the markers: the clone
 * renders as ordinary frames (its children — the flattened content — are kept).
 */
function cloneForSample(graph: SceneGraphLike, rootId: string) {
  const clones = deepCloneSubtree(graph, rootId);
  for (const c of clones) {
    delete c.components.instance;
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
      await doc.atomic('Replay sample', () => {
        for (const c of clones) dest.sceneGraph.addNode(c, c.parentId);
      });
      return newRootId;
    },
  };
}
