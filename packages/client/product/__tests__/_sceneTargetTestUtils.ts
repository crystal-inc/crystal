import { createElement, type ComponentType } from 'react';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import {
  LocalScene,
  nodeSceneTarget,
  resolveSceneTarget,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getCurrentLocalScene,
  setCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import {
  getCurrentDoc,
  setCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';

/** Capture a canvas registration for this document's exact main view. */
export function registerLiveTestScene(doc: WorkspaceDoc, scene?: LocalScene) {
  const presence = getDocumentPresence(doc);
  const pages = doc.getPages();
  const attached = useSceneStore.getState().graph;
  const page = pages.find((page) => page.sceneGraph === attached) ?? pages[0]!;
  const existing = getCurrentLocalScene(presence);
  const localScene =
    scene ??
    (existing && pages.some((page) => existing.isBasedOn(page.sceneGraph))
      ? existing
      : new LocalScene(page.sceneGraph));
  if (!pages.some((page) => localScene.isBasedOn(page.sceneGraph))) {
    throw new Error('Test canvas scene must belong to its captured document');
  }
  setCurrentLocalScene(localScene, presence);
  return {
    page,
    presence,
    localScene,
    release: () => {
      if (getCurrentLocalScene(presence) === localScene) {
        setCurrentLocalScene(null, presence);
      }
      if (localScene !== existing) localScene.clearAll();
      presence.clearLocal();
      if (getCurrentDoc() === doc) setCurrentDoc(null);
    },
  };
}

/** Publish the same committed + live scene pair that the mounted canvas owns. */
export function attachLiveTestScene(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  registerLiveTestScene(doc);
  return page;
}

/** Release the captured document's canvas before changing the foreground doc. */
export function clearLiveTestScene(
  doc: WorkspaceDoc | null = getCurrentDoc(),
): void {
  if (doc) setCurrentLocalScene(null, getDocumentPresence(doc));
}

/** Resolve a target through the same effective Engine projection used by Product. */
export function resolveTestSceneTarget(
  doc: WorkspaceDoc,
  target: SceneTarget,
): ResolvedSceneTarget {
  const page = doc.getPages()[0];
  const resolved = resolveSceneTarget({
    pageId: page.id,
    graph: page.sceneGraph,
    components: doc.componentIndex,
    target,
  });
  if (resolved === undefined) {
    throw new Error(
      `Unable to resolve test scene target: ${JSON.stringify(target)}`,
    );
  }
  return resolved;
}

/** Reactive test equivalent of the selected-scene hook used by production. */
export function useResolvedNodeTargets(ids: readonly string[]) {
  return useResolvedSceneTargets(ids.map(nodeSceneTarget)).targets;
}

/** Render an isolated inspector section through the same reactive target boundary as production. */
export function PropertyPanelSelectionHarness({
  ids,
  component,
}: {
  readonly ids: readonly string[];
  readonly component: ComponentType<{
    selection: PropertyPanelSelection;
  }>;
}) {
  const targets = useResolvedNodeTargets(ids);
  return createElement(component, {
    selection: createPropertyPanelSelection(targets),
  });
}
