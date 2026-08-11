import { createElement, type ComponentType } from 'react';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { nodeSceneTarget } from '@repo/engine/scene';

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
