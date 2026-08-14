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
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

/** Publish the same committed + live scene pair that the mounted canvas owns. */
export function attachLiveTestScene(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  return page;
}

/** Release the canvas-owned live scene between isolated DOM tests. */
export function clearLiveTestScene(): void {
  setCurrentLocalScene(null);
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
